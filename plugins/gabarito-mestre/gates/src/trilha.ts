/**
 * Trilha da entrega: 7 fases, marcas e progresso (GM-14, REQ-TRI-1 e FIEL-1 b). Núcleo puro: sem E/S, sem relógio, nunca lança.
 *
 * Regras (spec REQ-TRI-1; S3b de `t0b.md`, plano B como regra):
 * - Entrega identificada = a `dono.resposta` mais recente à pergunta (b) DA SESSÃO ATUAL (`fatos.sessao`), se o rótulo é um ID
 *   (casa `idPadrao` ancorado); sem sessão atual nunca liga por resposta (DP-2 ajuste 1, plano T3). Ou o ID de
 *   `idDaBranch` com 2º fato (spec com `PBI: <ID>`, `plano.json`, ledger). A pasta da entrega e o diário com evento não são 2º fato.
 *   FIEL-1 b: a branch sozinha não identifica entrega com PR `✓` (último mergeado, nenhum aberto); PR `?` (gh falhou) identifica.
 * - Fato próprio por fase; anterior a fase com fato = `✓`, menos aprovação sem `spec.aprovada` ⇒ `?` "não achei o registro da
 *   aprovação"; `●` = seguinte à última com fato. Fonte que falhou ou que não existe no repo (gh falho, diário que não ordena,
 *   branch sem o ID da entrega para plano e PR) ⇒ `?` "não consegui conferir <fase>", e depois dela nada é inferido:
 *   sem fato próprio ⇒ `?`, nunca `●` nem `○`.
 * - 2+ specs da entrega ⇒ spec `?` e `ambigua`, até uma `dono.resposta` com o título ou o caminho de uma delas, posterior à
 *   entrada da última spec do conjunto (DP-2 ajuste 2); a escolhida passa a ser "a spec".
 */
import { estadosPorTask, ordenar } from './loop.ts';
import { shaAceito } from './emenda.ts';
import type { Evento } from './tipos.ts';

export const FASES = Object.freeze(['ideia', 'spec', 'aprovacao', 'plano', 'execucao', 'pr', 'uso'] as const);
export type Marca = '✓' | '●' | '○' | '?';
export type SpecFato = { caminho: string; pbi: string | null; sha256: string; secoes: number; titulo: string };
export type FatosTrilha = {
  branch: string | null; idPadrao: string; specs: SpecFato[]; plano: { tasks: string[] } | null;
  ledger: boolean; gh: 'ok' | 'falhou' | 'nunca'; ultimas: { id: string; data: string }[];
  /** `session_id` da sessão que lê (DP-2 ajuste 1): só a resposta à pergunta (b) dela liga a entrega. Ausente ⇒ não liga por resposta. */
  sessao?: string | null;
  /** GM-36 T8 (REQ-DNO-4): a base da entrega (a de `lerBaseDaEntrega`). Ausente ou vazia ⇒ a regra de antes (nenhuma PR é filtrada por base). */
  baseEntrega?: string;
};
export type Trilha = {
  entrega: string | null; identificada: boolean; candidato: string | null; marcas: Marca[]; motivos: (string | null)[];
  fase: number | null; progresso: string; mudouDepois: boolean; ultimaConhecida: string | null; ambigua: SpecFato[];
};

const NOME_FASE = ['a ideia', 'a spec', 'a aprovação', 'o plano', 'a execução', 'o pedido de revisão', 'o uso'];
const SEM_REGISTRO_APROVACAO = 'não achei o registro da aprovação';
const SPEC_AMBIGUA = 'achei mais de uma spec desta entrega';
const naoConferi = (i: number): string => `não consegui conferir ${NOME_FASE[i]}`;
const IDX = { ideia: 0, spec: 1, aprovacao: 2, plano: 3, execucao: 4, pr: 5, uso: 6 } as const;

const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const lista = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const semPonto = (c: unknown): string => (typeof c === 'string' ? c.replace(/^\.\//, '') : '');
const chaveTexto = (s: unknown): string => (typeof s === 'string' ? s.trim().toLowerCase() : '');

/** `idPadrao` ancorado inteiro (a alternância fica dentro); regex inválida ou não texto ⇒ `null`. */
function ancorada(idPadrao: unknown): RegExp | null {
  if (typeof idPadrao !== 'string' || idPadrao.length > 200) return null;
  try {
    return new RegExp(`^(?:${idPadrao})$`);
  } catch {
    return null;
  }
}

/** ID da entrega pelo último segmento da branch (prefixo de 1 ou 2 tokens que casa `idPadrao` ancorado); `null` sem casamento. */
export function idDaBranch(branch: string | null, idPadrao: string): string | null {
  if (typeof branch !== 'string' || branch === '' || branch === 'main') return null;
  const re = ancorada(idPadrao);
  if (re === null) return null;
  const tokens = branch.slice(branch.lastIndexOf('/') + 1).split('-');
  const candidatos = [tokens[0], tokens.length >= 2 ? `${tokens[0]}-${tokens[1]}` : ''];
  for (const c of candidatos) if (c !== '' && re.test(c)) return c;
  return null;
}

const fatoMedido = (e: Evento, chave: string): Record<string, unknown> | null =>
  e.tipo === 'fato.medido' && obj(e.dados).chave === chave ? obj(obj(e.dados).valor) : null;

/** Notas que já são âncora de pergunta própria do painel ((a), (d), pendência): nunca são a âncora de (b) (Emenda 2 consolidada). */
const NOTA_COM_PERGUNTA: ReadonlySet<unknown> = new Set(['assunto', 'duvida', 'pendencia', 'ideia']);

/**
 * Âncora da pergunta (b) da sessão (DP-2 ajuste 1; Sombra 7c74258a): `<sessao>:<seq>` do 1º evento de trabalho dela — `fato.medido`
 * que não é de chave `spec` (âncora de (c)) ou `nota` que não é pergunta própria (`assunto`, `duvida`, `pendencia`), para (b) nunca
 * dividir id com outra pergunta. REGRA ÚNICA: `perguntas.ts` importa esta função. Sem sessão ou sem esse evento ⇒ `null` ((b) não
 * abre: falha fechada).
 */
export function ancoraDaPerguntaB(eventos: Evento[], sessao: string | null): string | null {
  if (typeof sessao !== 'string' || sessao === '' || !Array.isArray(eventos)) return null;
  const e = eventos.find((x) => x?.sessao === sessao
    && ((x.tipo === 'fato.medido' && obj(x.dados).chave !== 'spec') || (x.tipo === 'nota' && !NOTA_COM_PERGUNTA.has(obj(x.dados).tipo))));
  return e !== undefined ? `${sessao}:${e.seq}` : null;
}

/** Rótulo da 1ª `dono.resposta` (a mais antiga vence: corrida entre sessões não troca a escolha) à pergunta (b) da sessão, posterior à âncora; só vale se é um ID de entrega. */
function ligadaPorResposta(evs: Evento[], re: RegExp | null, sessao: unknown): string | null {
  if (re === null || typeof sessao !== 'string') return null;
  const ancora = ancoraDaPerguntaB(evs, sessao);
  if (ancora === null) return null;
  const desde = evs.findIndex((e) => e.sessao === sessao && `${sessao}:${e.seq}` === ancora);
  for (let i = desde + 1; i < evs.length; i++) {
    if (evs[i].tipo !== 'dono.resposta' || obj(evs[i].dados).pergunta !== ancora) continue;
    const rotulo = obj(evs[i].dados).rotulo;
    return typeof rotulo === 'string' && re.test(rotulo) ? rotulo : null;
  }
  return null;
}

/** `em` (ms) da última `entrega.reaberta` válida da entrega (`em` ilegível não zera a anterior); `NaN` sem reabertura. A regra única de `prs()` e de `prSoPeloTitulo` (c2 r1 MAJOR). */
function reabertaMsDe(evs: Evento[], entrega: string | null): number {
  let reabertaMs = NaN;
  for (const e of evs) {
    if (entrega === null || e.tipo !== 'entrega.reaberta' || obj(e.dados).entrega !== entrega) continue;
    const em = ms(obj(e.dados).em);
    if (!Number.isNaN(em)) reabertaMs = Math.max(reabertaMs || -Infinity, em); // `em` ilegível não zera a reaberta anterior (r1 MINOR)
  }
  return reabertaMs;
}

/** O PR mergeado (fato `v`, medido em `ts`) conta depois da última reabertura? Só o `mergeado_em` (ou o `ts` do fato sem ele) posterior a `reabertaMs` publica; sem reabertura, sempre. */
function mergeadoAposReaberta(v: Record<string, unknown>, ts: string, reabertaMs: number): boolean {
  return Number.isNaN(reabertaMs) || !((typeof v.mergeado_em === 'string' ? ms(v.mergeado_em) : ms(ts)) <= reabertaMs);
}

type EstadoPr = {
  ultimo: { numero: number; estado: string } | null; aberto: number | null; mergeado: number | null;
  /** PRs da entrega vistos (os de `foraDaBase` contam: a fonte respondeu, a fase PR não vira "não consegui conferir"). */
  total: number;
  /** GM-36 T8: o maior PR mergeado que `baseEntrega` tirou da conta (entrou em outra base que não a da entrega nem `main`); `null` sem filtro ou sem PR assim. */
  foraDaBase: { numero: number; base: string } | null;
};

/**
 * Último estado medido por número; "último PR" = maior número; `aberto` = maior número aberto. GM-33 T31 (#97, REQ-MIU-1): o PR achado só por `via: 'titulo'`
 * nunca publica sozinho (sai daqui, como a `via` desconhecida; só o aviso de plano aberto o conta, `comTitulo`); o descarte por head (head que não casa a entrega)
 * vale para `via: 'head'` ou fato sem `via`. `entrega.reaberta` (a última) tira o PR mergeado até ela (`mergeado_em`, ou o `ts` do fato sem ele): reabrir despublica.
 * `entrega` ausente ⇒ sem descarte (só os testes antigos de `prs` não passam por `trilhaDe`).
 * GM-36 T8 (REQ-DNO-4, #150): com `baseEntrega`, o PR mergeado com base conhecida (texto não vazio), diferente da base da entrega e de `main`, não conta como mergeado (a PR que entrou só em `next`,
 * com a base da entrega em `main`, não cumpre a fase PR); fato sem base, ou sem `baseEntrega`, conta como antes. Quem tem `entrega.encerrada` vigente não passa `baseEntrega`.
 */
function prs(evs: Evento[], entrega: string | null, idPadrao: string, ignorar?: (v: Record<string, unknown>) => boolean, comTitulo = false, baseEntrega?: string): EstadoPr {
  const por = new Map<number, string>();
  const fora = new Map<number, string>();
  const reabertaMs = reabertaMsDe(evs, entrega);
  for (const e of evs) {
    const v = fatoMedido(e, 'pr');
    if (!v || !Number.isInteger(v.numero) || typeof v.estado !== 'string') continue;
    fora.delete(v.numero as number);
    if (ignorar !== undefined && ignorar(v)) { por.delete(v.numero as number); continue; } // GM-23 T14: só o aviso de plano aberto ignora (a fase PR de `trilhaDe` não)
    if (v.via !== undefined && v.via !== 'head' && !(v.via === 'titulo' && comTitulo)) { por.delete(v.numero as number); continue; } // #97: título sozinho e `via` desconhecida não publicam
    if (v.estado === 'mergeado' && !mergeadoAposReaberta(v, e.ts, reabertaMs)) { por.delete(v.numero as number); continue; }
    if (entrega !== null && v.via !== 'titulo' && typeof v.branch === 'string' && v.branch !== '' && idDaBranch(v.branch, idPadrao) !== entrega) {
      por.delete(v.numero as number); // o PR "saiu" da entrega: o head de outra entrega (a remedição por número pode revelá-lo)
      continue;
    }
    // GM-36 T8 r2: depois do descarte por head (o PR de outra entrega nunca vira aviso desta)
    if (v.estado === 'mergeado' && baseEntrega !== undefined && typeof v.base === 'string' && v.base !== '' && v.base !== baseEntrega && v.base !== 'main') {
      por.delete(v.numero as number); // GM-36 T8: entrou em outra base (a `next` de uma entrega com base `main`): falta o merge da release
      fora.set(v.numero as number, v.base);
      continue;
    }
    por.set(v.numero as number, v.estado);
  }
  let ultimo: EstadoPr['ultimo'] = null;
  let aberto: number | null = null;
  let mergeado: number | null = null;
  for (const [numero, estado] of por) {
    if (estado === 'mergeado' && (mergeado === null || numero > mergeado)) mergeado = numero;
    if (ultimo === null || numero > ultimo.numero) ultimo = { numero, estado };
    if (estado === 'aberto' && (aberto === null || numero > aberto)) aberto = numero;
  }
  let foraDaBase: EstadoPr['foraDaBase'] = null;
  for (const [numero, base] of fora) if (foraDaBase === null || numero > foraDaBase.numero) foraDaBase = { numero, base };
  return { ultimo, aberto, mergeado, total: por.size + fora.size, foraDaBase };
}

/**
 * GM-33 T31 (#97, REQ-MIU-1): o maior PR mergeado casado SÓ pelo título (`via: 'titulo'`), que não publica sozinho; vira aviso com o comando `encerrar`. `null` quando
 * não há, quando algum PR por `head` com a `base` da entrega (`main` por omissão) já publica, quando o dono já encerrou (`entrega.encerrada` vigente) ou quando o PR é `pr.parcial` da entrega.
 */
export function prSoPeloTitulo(eventos: Evento[], entrega: string, base = 'main'): number | null {
  const ord = Array.isArray(eventos) ? ordenar(eventos) : { ok: false as const };
  if (!ord.ok || encerramentoDe(ord.eventos, entrega).encerrada) return null;
  const parciais = new Set<number>();
  let titulo: number | null = null;
  const porNumero = new Map<number, { v: Record<string, unknown>; ts: string }>();
  const reabertaMs = reabertaMsDe(ord.eventos, entrega);
  for (const e of ord.eventos) {
    const d = obj(e.dados);
    if (e.tipo === 'pr.parcial' && d.entrega === entrega && Number.isInteger(d.pr)) parciais.add(d.pr as number);
    const v = fatoMedido(e, 'pr');
    if (v && Number.isInteger(v.numero) && typeof v.estado === 'string') porNumero.set(v.numero as number, { v, ts: e.ts });
  }
  for (const [numero, { v, ts }] of porNumero) {
    if (v.estado !== 'mergeado' || parciais.has(numero)) continue;
    // só o head que PUBLICA cala o aviso: a base da entrega (como `podeEncerrar`) e mergeado depois da última reabertura (a regra de `prs()`, `mergeadoAposReaberta`)
    if (v.via === 'head' && v.base === base && mergeadoAposReaberta(v, ts, reabertaMs)) return null;
    const via = v.via;
    if (via === 'titulo' && (titulo === null || numero > titulo)) titulo = numero;
  }
  return titulo;
}

/**
 * GM-36 T8 (REQ-DNO-4, #150): o aviso do painel da PR da entrega que entrou só em outra base (`next`, com a base da entrega em `main`) e por isso não publica: `{pr, base}` (o maior número)
 * ou `null`. Mesmos fatos e mesma regra da fase PR de `trilhaDe` (`prs` com `baseEntrega`); sem `baseEntrega`, com `entrega.encerrada` vigente, ou com outra PR que já cumpre a fase PR, `null`.
 */
export function prForaDaBaseDaEntrega(eventos: Evento[], entrega: string, idPadrao: string, baseEntrega: string | undefined): { pr: number; base: string } | null {
  const ord = Array.isArray(eventos) ? ordenar(eventos) : { ok: false as const };
  if (!ord.ok || typeof baseEntrega !== 'string' || baseEntrega === '' || encerramentoDe(ord.eventos, entrega).encerrada) return null;
  const p = prs(ord.eventos, entrega, idPadrao, undefined, false, baseEntrega);
  if (p.foraDaBase === null || (p.ultimo !== null && p.ultimo.estado === 'mergeado' && p.aberto === null)) return null;
  return { pr: p.foraDaBase.numero, base: p.foraDaBase.base };
}

const escapar = (id: string): string => id.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
const ms = (v: unknown): number => (typeof v === 'string' ? Date.parse(v) : NaN);

export type Encerramento = {
  /** Vale `entrega.encerrada` (a 1ª do ciclo) sem `entrega.reaberta` posterior. */
  encerrada: boolean;
  /** A 1ª `entrega.encerrada` do ciclo atual (duplicata de duas sessões vale a 1ª), ou `null`. */
  primeira: { pr: number; via: string; mergeado_em: string; versao?: string } | null;
  /** `em` da última `entrega.reaberta`, ou `null`. */
  reabertaEm: string | null;
  /** PRs que já encerraram a entrega em ciclos anteriores ou no atual: nenhum encerra de novo. */
  prsQueEncerraram: number[];
};

/**
 * GM-15 T3 (REQ-ENT-1 c, d): estado de encerramento da entrega `id`, puro (nunca lança). O diário que não ordena não afirma (`encerrada: false`).
 * Depois de uma `entrega.reaberta` só vale uma `entrega.encerrada` posterior a ela, de PR que ainda não encerrou e cujo `mergeado_em`
 * (o `mergedAt` do GitHub, nunca o `ts` da medição) é posterior a `em`.
 */
export function encerramentoDe(eventos: Evento[], id: string): Encerramento {
  const vazio: Encerramento = { encerrada: false, primeira: null, reabertaEm: null, prsQueEncerraram: [] };
  const ord = Array.isArray(eventos) ? ordenar(eventos) : { ok: false as const };
  if (!ord.ok) return vazio;
  const usados = new Set<number>();
  let reabertaEm: string | null = null;
  let primeira: Encerramento['primeira'] = null;
  for (const e of ord.eventos) {
    const d = obj(e.dados);
    if (d.entrega !== id) continue;
    if (e.tipo === 'entrega.reaberta') {
      reabertaEm = typeof d.em === 'string' ? d.em : reabertaEm;
      primeira = null;
    } else if (e.tipo === 'entrega.encerrada' && primeira === null && Number.isInteger(d.pr) && typeof d.mergeado_em === 'string') {
      // GM-18 (REQ-ENC-1 iv, D4): o dono re-encerra pela ordem do diário, sem PR novo; `head`/`titulo` seguem exigindo PR novo.
      if (reabertaEm !== null && d.via !== 'dono' && !(ms(d.mergeado_em) > ms(reabertaEm) && !usados.has(d.pr as number))) continue; // re-encerramento só com PR novo
      primeira = { pr: d.pr as number, via: String(d.via), mergeado_em: d.mergeado_em, ...(typeof d.versao === 'string' ? { versao: d.versao } : {}) };
      usados.add(d.pr as number);
    }
  }
  return { encerrada: primeira !== null, primeira, reabertaEm, prsQueEncerraram: [...usados] };
}

export type PrMedido = { numero: number; estado: string; base?: string | null; via?: string | null; branch?: string | null; mergeado_em?: string | null };

/** Margem de relógio entre a máquina e o GitHub para comparar o `mergeado_em` do PR com a última integração (GM-21 DT2). */
const MARGEM_RELOGIO_MS = 5 * 60 * 1000;

/**
 * GM-21 T1 (REQ-ENC-1, DT1, a regra ÚNICA de "plano aberto"; `podeEncerrar` e a fase PR de `trilhaDe` a usam): as tasks de `tasks` que não estão integradas
 * nem fora (`adiada`/`cortada`), pela mesma `estadosPorTask` de `integradas`. Task em `invalidas` (reabertura de origem inválida) conta como aberta.
 * Diário que não ordena ou não projeta ⇒ `[]` (lado seguro: a regra de hoje). Evento de task fora do plano é ignorado, como na trilha.
 */
export function tasksAbertas(tasks: string[], eventos: Evento[]): string[] {
  const ids = lista<string>(tasks).filter((t) => typeof t === 'string');
  if (ids.length === 0 || !Array.isArray(eventos)) return [];
  const ord = ordenar(eventos);
  if (!ord.ok) return [];
  const r = estadosPorTask(ids, ord.eventos, true);
  if (!r.ok) return [];
  return ids.filter((id) => {
    if (r.invalidas.has(id)) return true;
    const est = r.estados.get(id)?.estado;
    return est !== 'integrada' && est !== 'adiada' && est !== 'cortada';
  });
}

/**
 * GM-21 DT1 (r1 MAJOR-2): o plano aberto impede a fase PR (a regra única de "publicada") SALVO com `entrega.encerrada` vigente: o encerramento do dono manda,
 * em `trilhaDe` como em `entregaPublicada` (guarda.ts). `plano` ausente ⇒ nunca impede (a regra de hoje).
 */
export function planoImpedePublicada(plano: { tasks: string[] } | null, eventos: Evento[], entrega: string): boolean {
  return plano !== null && planoAberto(plano.tasks, eventos) && !encerramentoDe(eventos, entrega).encerrada;
}

/**
 * GM-21 DT1 (r1 MAJOR-1): o aviso do `painel.mjs estado`: a entrega tem PR mergeado (o de maior número; PR aberto não muda nada) que NÃO a publica só por causa do plano aberto.
 * Devolve `{pr, abertas}` ou `null`. Mesmos fatos e mesma regra da fase PR de `trilhaDe` (sem leitura do `gh`: só o diário); sem estado, a cada leitura.
 */
export function avisoDePlanoAberto(eventos: Evento[], entrega: string, idPadrao: string, plano: { tasks: string[] } | null): { pr: number; abertas: string[] } | null {
  const ord = Array.isArray(eventos) ? ordenar(eventos) : { ok: false as const };
  if (!ord.ok || plano === null || !planoImpedePublicada(plano, ord.eventos, entrega)) return null;
  const evs = ord.eventos;
  // GM-23 T14 (REQ-PNL-1, S11, N3): (a) PR já reconhecido por `pr.parcial` não avisa; (b) PR de branch alheia (nenhuma das branches medidas da entrega) MERGEADO antes do 1º evento da entrega
  // (o `mergeado_em` do fato `pr`) é anterior ao loop e não avisa; as 2 condições juntas (a virada `next ⇒ main` é posterior). Sem `branch` medida ou sem `mergeado_em` (fato antigo) nada é filtrado.
  const parciais = new Set<number>();
  const proprias = new Set<string>();
  for (const e of evs) {
    const d = obj(e.dados);
    if (e.tipo === 'pr.parcial' && d.entrega === entrega && Number.isInteger(d.pr)) parciais.add(d.pr as number);
    const b = fatoMedido(e, 'branch');
    if (b && typeof b.nome === 'string' && b.nome !== '') proprias.add(b.nome);
  }
  const inicio = evs.length === 0 ? NaN : Math.min(...evs.map((e) => ms(e.ts)));
  const p = prs(evs, entrega, idPadrao, (v) => {
    if (parciais.has(v.numero as number)) return true;
    return proprias.size > 0 && typeof v.branch === 'string' && !proprias.has(v.branch) && ms(v.mergeado_em) < inicio;
  }, true); // GM-33 T31: o aviso de plano aberto conta também o PR casado só pelo título (é o que ele avisa; não publica)
  if (p.mergeado === null) return null;
  return { pr: p.mergeado, abertas: tasksAbertas(plano.tasks, ord.eventos) };
}

/** `true` se `tasksAbertas` não é vazia. */
export function planoAberto(tasks: string[], eventos: Evento[]): boolean {
  return tasksAbertas(tasks, eventos).length > 0;
}

/**
 * GM-15 T3 (REQ-ENT-1 a, b, c): este PR pode encerrar a entrega `id`? PR com a `base` da entrega (GM-20 REQ-CRD-2: parâmetro, `main` por omissão; fato sem `base` nunca encerra), mergeado, head casando
 * o ID (`via: 'head'`; GM-33 T31 #97: a `via: 'titulo'` não encerra, vira aviso), que ainda não encerrou; depois de `entrega.reaberta`, só com `mergeado_em` posterior a `em`.
 * GM-21 T1: (DT1) com `plano` (as tasks do `plano.json`) e alguma aberta (`planoAberto`), nenhum PR encerra, por nenhuma `via`; sem `plano` (ou `null`), a regra de hoje.
 * (DT2) entrega com ao menos 1 `task.integrada`: só encerra o PR com `mergeado_em` >= o `ts` da última integração menos 5 min (margem de relógio).
 */
export function podeEncerrar(eventos: Evento[], id: string, pr: PrMedido, base = 'main', plano: { tasks: string[] } | null = null): boolean {
  if (pr === null || typeof pr !== 'object' || pr.estado !== 'mergeado' || pr.base !== base || !Number.isInteger(pr.numero)) return false;
  if (pr.via !== 'head' || idDaBranch(pr.branch ?? null, escapar(id)) !== id) return false; // GM-33 T31 (#97): só a branch da entrega encerra; o título sozinho vira aviso (`prSoPeloTitulo`)
  const enc = encerramentoDe(eventos, id);
  if (enc.encerrada || enc.prsQueEncerraram.includes(pr.numero)) return false;
  if (plano !== null && typeof plano === 'object' && planoAberto(plano.tasks, eventos)) return false;
  const integracoes = Array.isArray(eventos) ? eventos.filter((e) => e?.tipo === 'task.integrada').map((e) => ms(e.ts)) : [];
  if (integracoes.length > 0) {
    const ultima = Math.max(...integracoes); // `ts` ilegível ⇒ NaN ⇒ não afirma (não encerra)
    if (!(ms(pr.mergeado_em) >= ultima - MARGEM_RELOGIO_MS)) return false;
  }
  return enc.reabertaEm === null || ms(pr.mergeado_em) > ms(enc.reabertaEm);
}

/**
 * O rótulo (já sem caixa e aparado) que aceita 1 spec como "a spec": título, caminho, nome do arquivo, ou `…` + final do caminho
 * (rótulo gravável de ≤ 60 caracteres quando título e caminho não cabem ou se repetem; `perguntas.ts` escolhe o que cabe).
 */
export function rotuloCasaSpec(s: { caminho: unknown; titulo: unknown }, r: string): boolean {
  if (r === '') return false;
  const caminho = chaveTexto(semPonto(s.caminho));
  return chaveTexto(s.titulo) === r || caminho === r || caminho.split('/').pop() === r || (r.startsWith('…') && r.length > 1 && caminho.endsWith(r.slice(1)));
}

/**
 * Âncora da pergunta (c) (REGRA ÚNICA: `perguntas.ts` importa esta função e `escolhaDaSpec` só aceita resposta a este id):
 * `<sessao>:<seq>` da 1ª entrada do caminho que completou o conjunto de `caminhos`; sem entrada medida de todos ⇒ `null`.
 */
export function ancoraDaPerguntaC(eventos: Evento[], caminhos: string[]): string | null {
  const alvo = new Set(caminhos.map(semPonto));
  const vistos = new Set<string>();
  let ancora: Evento | null = null;
  for (const e of eventos) {
    const c = semPonto(fatoMedido(e, 'spec')?.caminho);
    if (alvo.has(c) && !vistos.has(c)) {
      vistos.add(c);
      ancora = e;
    }
  }
  return ancora !== null && vistos.size === alvo.size ? `${ancora.sessao}:${ancora.seq}` : null;
}

/**
 * Escolha da pergunta (c): resposta À PERGUNTA (c) (`pergunta` = âncora de `ancoraDaPerguntaC`) cujo rótulo (título, caminho, nome do
 * arquivo ou `…`+final do caminho: `rotuloCasaSpec`) casa com exatamente 1 das specs. Resposta a outra pergunta não resolve.
 */
function escolhaDaSpec(evs: Evento[], specs: SpecFato[]): SpecFato | null {
  const id = ancoraDaPerguntaC(evs, specs.map((s) => s.caminho as string));
  if (id === null) return null;
  const entrada = evs.findIndex((e) => `${e.sessao}:${e.seq}` === id);
  for (let i = entrada + 1; i < evs.length; i++) {
    if (evs[i].tipo !== 'dono.resposta' || obj(evs[i].dados).pergunta !== id) continue;
    const r = chaveTexto(obj(evs[i].dados).rotulo);
    if (r === '') continue;
    const casam = specs.filter((s) => rotuloCasaSpec(s, r));
    if (casam.length === 1) return casam[0];
  }
  return null;
}

/**
 * Integradas do plano; `null` se algum ciclo de task do diário é impossível (diário inválido para a execução). Reabertura de origem inválida afeta só a task
 * dela (GM-15 T25, MAJOR-2: `estadosPorTask`, a regra única de `proximaAcao` e do pouso): ela não conta como integrada e as outras seguem contadas.
 */
function integradas(tasks: string[], evs: Evento[]): number | null {
  const r = estadosPorTask(tasks, evs, true);
  if (!r.ok) return null;
  let n = 0;
  for (const est of r.estados.values()) if (est.estado === 'integrada') n++;
  return n;
}

const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
const ideias = (evs: Evento[]): string =>
  plural(evs.filter((e) => e.tipo === 'nota' && obj(e.dados).tipo === 'ideia').length, 'ideia anotada', 'ideias anotadas');

function ultimaConhecida(ultimas: unknown): string | null {
  let melhor: { id: string; data: string } | null = null;
  for (const u of lista<{ id: unknown; data: unknown }>(ultimas)) {
    if (typeof u?.id !== 'string' || typeof u.data !== 'string') continue;
    if (melhor === null || u.data > melhor.data) melhor = { id: u.id, data: u.data };
  }
  return melhor?.id ?? null;
}

function naoIdentificada(fatos: FatosTrilha, evs: Evento[], candidato: string | null): Trilha {
  return {
    entrega: null, identificada: false, candidato, marcas: ['●', '○', '○', '○', '○', '○', '○'], motivos: Array(7).fill(null),
    fase: 1, progresso: ideias(evs), mudouDepois: false, ultimaConhecida: ultimaConhecida(fatos?.ultimas), ambigua: [],
  };
}

/** `true` = fato próprio; `false` = sem fato; texto = `?` com o motivo. `propaga`: a fonte faltou (nada depois é inferido). */
type Celula = { fato: true | false | string; propaga: boolean };

export function trilhaDe(fatos: FatosTrilha, eventos: Evento[]): Trilha {
  const f = obj(fatos) as FatosTrilha;
  const ord = Array.isArray(eventos) ? ordenar(eventos) : { ok: true as const, eventos: [] as Evento[] };
  const corrompido = !ord.ok;
  const evs = ord.ok ? ord.eventos : [];
  const re = ancorada(f.idPadrao);
  const daBranch = idDaBranch(f.branch, f.idPadrao);
  const ligada = ligadaPorResposta(evs, re, f.sessao);
  const candidato = ligada ?? daBranch;
  if (candidato === null) return naoIdentificada(f, evs, null);

  const specs = lista<SpecFato>(f.specs).filter((s) => s !== null && typeof s === 'object');
  const doId = specs.filter((s) => s.pbi === candidato);
  const plano = f.plano !== null && typeof f.plano === 'object' ? { tasks: lista<string>(f.plano.tasks) } : null;
  const segundo = doId.length >= 1 || plano !== null || f.ledger === true;
  const semFonte = daBranch !== candidato; // sem branch com o ID: nem plano.json nem `gh pr list --head` têm onde procurar
  // GM-33 T31 (#97): o PR só de título conta na fase PR só com `entrega.encerrada` vigente (o dono o confirmou em `encerrar`: a mesma regra de `entregaPublicada`)
  // GM-36 T8 (REQ-DNO-4): a PR que entrou só em outra base (`next`, com a base da entrega em `main`) não cumpre a fase PR, salvo com `entrega.encerrada` vigente (o dono confirmou)
  const encerrada = !corrompido && encerramentoDe(evs, candidato).encerrada;
  const pr = prs(evs, candidato, f.idPadrao, undefined, encerrada, !encerrada && typeof f.baseEntrega === 'string' && f.baseEntrega !== '' ? f.baseEntrega : undefined);

  // Fase PR: fonte falhou ⇒ `?`; senão último (maior número) mergeado e nenhum aberto.
  let celPr: Celula;
  if (f.gh === 'falhou' || corrompido || (pr.total === 0 && semFonte)) celPr = { fato: naoConferi(IDX.pr), propaga: true };
  // GM-21 DT1 (emenda 1): a regra única de "publicada" é esta fase; com task aberta no plano, o PR mergeado não a cumpre (a entrega segue identificada).
  else celPr = { fato: pr.ultimo !== null && pr.ultimo.estado === 'mergeado' && pr.aberto === null && !planoImpedePublicada(plano, evs, candidato), propaga: false };

  if (ligada === null && !(segundo && celPr.fato !== true)) return naoIdentificada(f, evs, candidato);
  const entrega = candidato;

  // Spec: exatamente 1 da entrega, ou a escolhida na pergunta (c).
  let spec: SpecFato | null = doId.length === 1 ? doId[0] : null;
  let ambigua: SpecFato[] = [];
  if (doId.length >= 2) {
    spec = escolhaDaSpec(evs, doId);
    if (spec === null) ambigua = doId;
  }

  // Aprovação: `spec.aprovada` de "a spec" (ou de qualquer uma das candidatas; sem spec conhecida, qualquer), com qualquer sha.
  const alvos = spec !== null ? [spec] : ambigua;
  const aprovacoes = evs.filter((e) => e.tipo === 'spec.aprovada' && (alvos.length === 0 || alvos.some((s) => semPonto(s.caminho) === semPonto(obj(e.dados).spec))));
  const aprovado = aprovacoes.length > 0;
  const ultimaAprovacao = aprovado ? obj(aprovacoes[aprovacoes.length - 1].dados) : null;
  // T54 (emenda 54): "mudou depois" = o sha atual não é o último aceito (regra única `shaAceito`: aprovação ou cadeia de emendas aplicadas).
  const dosAlvos = (caminho: string): boolean => alvos.length === 0 || alvos.some((s) => semPonto(s.caminho) === semPonto(caminho));
  const mudouDepois = spec !== null && ultimaAprovacao !== null && !shaAceito(evs, spec.sha256, dosAlvos);

  const nInteg = plano !== null && !corrompido ? integradas(plano.tasks, evs) : 0;
  const planoMedido = evs.some((e) => fatoMedido(e, 'plano') !== null);

  const celulas: Celula[] = [
    { fato: true, propaga: false },
    ambigua.length > 0 ? { fato: SPEC_AMBIGUA, propaga: false } : { fato: spec !== null, propaga: false },
    corrompido ? { fato: naoConferi(IDX.aprovacao), propaga: true } : { fato: aprovado, propaga: false },
    plano === null && !planoMedido && semFonte ? { fato: naoConferi(IDX.plano), propaga: true } : { fato: plano !== null, propaga: false },
    corrompido || nInteg === null
      ? { fato: naoConferi(IDX.execucao), propaga: true }
      : { fato: plano !== null && plano.tasks.length > 0 && nInteg === plano.tasks.length, propaga: false },
    celPr,
    { fato: false, propaga: false },
  ];

  let ult = -1;
  celulas.forEach((c, i) => { if (c.fato === true) ult = i; });
  const marcas: Marca[] = [];
  const motivos: (string | null)[] = [];
  celulas.forEach((c, i) => {
    if (c.fato === true) { marcas.push('✓'); motivos.push(null); }
    else if (typeof c.fato === 'string') { marcas.push('?'); motivos.push(c.fato); }
    else if (i < ult && i === IDX.aprovacao) { marcas.push('?'); motivos.push(SEM_REGISTRO_APROVACAO); }
    else if (i < ult) { marcas.push('✓'); motivos.push(null); }
    else if (i === ult + 1) { marcas.push('●'); motivos.push(null); }
    else { marcas.push('○'); motivos.push(null); }
  });
  const sem = celulas.findIndex((c) => c.propaga);
  if (sem >= 0) {
    for (let i = sem + 1; i < 7; i++) {
      if (celulas[i].fato === true) continue;
      marcas[i] = '?';
      motivos[i] = typeof celulas[i].fato === 'string' ? (celulas[i].fato as string) : naoConferi(i);
    }
  }

  const atual = marcas.indexOf('●');
  const k = atual >= 0 ? atual : Math.min(marcas.lastIndexOf('✓') + 1, IDX.uso);
  return {
    entrega, identificada: true, candidato, marcas, motivos, fase: atual >= 0 ? atual + 1 : null,
    progresso: progresso(k, { evs, spec, plano, nInteg: nInteg ?? 0, pr }), mudouDepois, ultimaConhecida: null, ambigua,
  };
}

type Dados = { evs: Evento[]; spec: SpecFato | null; plano: { tasks: string[] } | null; nInteg: number; pr: EstadoPr };

/** Uma linha por fase atual (spec REQ-TRI-1 "Progresso"); falta o dado da fase ⇒ cai na fase anterior. */
function progresso(k: number, d: Dados): string {
  const secoes = (s: SpecFato) => `spec com ${plural(Number.isInteger(s.secoes) ? s.secoes : 0, 'seção', 'seções')}`;
  const tasks = (p: { tasks: string[] }) => {
    const m = p.tasks.length;
    return d.nInteg === 0 ? plural(m, 'task', 'tasks') : `${d.nInteg} de ${plural(m, 'task integrada', 'tasks integradas')}`;
  };
  if (k >= IDX.uso && d.pr.ultimo !== null && d.pr.ultimo.estado === 'mergeado') {
    let versao: string | null = null;
    for (const e of d.evs) {
      const tag = fatoMedido(e, 'release')?.tag;
      const m = typeof tag === 'string' ? /(\d+\.\d+\.\d+)/.exec(tag) : null;
      if (m) versao = m[1];
    }
    return `pedido de revisão #${d.pr.ultimo.numero} aceito · ${versao !== null ? `versão ${versao} publicada` : 'aguardando publicação'}`;
  }
  if (k >= IDX.pr && d.pr.aberto !== null) return `pedido de revisão #${d.pr.aberto} aberto`;
  if (k >= IDX.execucao && d.plano !== null && d.plano.tasks.length > 0) return tasks(d.plano);
  if (k >= IDX.plano && d.spec !== null) return secoes(d.spec);
  if (k === IDX.aprovacao && d.spec !== null) return `${secoes(d.spec)} · falta aprovar`;
  return ideias(d.evs);
}
