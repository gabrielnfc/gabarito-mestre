/**
 * Métricas do diário (GM-28 T10, REQ-MET-1, #134 item 1). Núcleo puro: sem E/S, sem relógio, nunca lança. Lê os eventos de UMA entrega e devolve o que o diário prova;
 * o comando `loop.mjs metricas` (`scripts/loop-metricas.mjs`) lê os arquivos e chama isto. É a régua que a medição S-M pede para repetir (gatilho da 2.9.0: falta de coordenação acima de 20 % do tempo parado).
 *
 * Por item (a entrega, as tasks dela), nunca por pessoa nem por sessão: a saída não traz autor, e-mail, sessão nem arquivo.
 *
 * O QUE SE MEDE (tudo em segundos; `null` é "não sei", nunca 0):
 *  - Janela: da 1ª `task.iniciada` ao último evento que não é de publicação (`entrega.encerrada`, `entrega.reaberta`, `pr.parcial`). Nenhuma task iniciada ⇒ janela vazia e zeros de verdade.
 *    Espera ainda aberta no fim da janela conta até o fim dela (o diário não vê além do último evento).
 *  - Com agente: a UNIÃO dos intervalos de `task.iniciada` até `task.concluida` ou `review.veredito` da mesma task (2 agentes ao mesmo tempo contam 1 vez); o agente ainda em voo no fim da janela conta até o fim dela. O intervalo ACIMA de 3 h fica fora e é
 *    contado à parte (`fora_do_limite`: quantos e quanto); a retomada (`task.reaberta`) abandona o intervalo, que não conta.
 *  - Parado: a janela menos o tempo com agente e menos o `fora_do_limite`. Cada segundo parado tem UMA causa, na ordem: dono (item do dono aberto), teto (task em `no_teto`), emenda (proposta sem julgamento),
 *    espera declarada (uma chave por motivo), pouso (de `sessao.pouso` à próxima `sessao.retomada`) e, no que sobra, `sem_causa`. As causas somam o parado.
 *  - Esperou o dono: OUTRA coluna, que não entra na soma das causas: o parado em que o dono é quem resolve: o item do dono, o teto que o dono liberou (ou cortou) e a emenda que o dono julgou.
 *    Teto ainda aberto ou liberado pela Sombra não é "esperou o dono": o diário não diz quem o resolveria.
 *  - Rodadas: por task aprovada, a rodada da última aprovação; e quantas reprovações foram na 1ª rodada. O veredito avulso dentro do teto não é rodada.
 *  - De aprovada a integrada: por task, da última aprovação até `task.integrada`.
 *  - Reprovações: quantas, quantas sem `review.categorias` da mesma task e rodada, e a contagem por categoria (a lista fechada, com zeros).
 *
 * O item do dono é o do núcleo (`duvidasDoDono`, fila.ts), lido depois de cada evento: dúvida do dono, dúvida da Sombra que voltou ao dono (`fora_da_regra` ou 2 falhas), nota antiga de dúvida e operação do dono (`sombra perguntar` que falhou 2 vezes); abre quando o item aparece e fecha quando some.
 * Limite declarado: o início da espera pela aprovação da spec só aparece em parte dos diários (o 1º `fato.medido` da spec com o mesmo sha256, em 14 de 139 no spike); onde não aparece, ela não é causa e o tempo cai em "sem causa".
 * Evento repetido entre clones conta 1 vez (chave: entrega, sessão, seq, ts, tipo). Diário que não é lista, que não ordena (`ordenar` do núcleo), com evento de task sem `task` ou com sequência
 * que a tabela de task recusa ⇒ "não sei" em todo campo, com o motivo (sem citar sessão nem arquivo).
 */
import { esperasVigentes, estadoDe, ordenar, TIPOS_DE_TASK } from './loop.ts';
import type { EstadoTask } from './loop.ts';
import { CATEGORIAS_DE_ACHADO, MOTIVOS_ESPERA, formaInvalida } from './formas.ts';
import { duvidasDoDono } from './fila.ts';
import { SESSAO_EMENDAS } from './emenda.ts';
import type { Evento } from './tipos.ts';

/** O intervalo de agente acima disto não é tempo com agente (REQ-MET-1): fica à parte. */
export const LIMITE_COM_AGENTE_S = 3 * 3600;
const LIMITE_MS = LIMITE_COM_AGENTE_S * 1000;
/** Eventos da publicação: o que acontece depois do loop acabar não é parada do loop. */
const PUBLICACAO: ReadonlySet<string> = new Set(['entrega.encerrada', 'entrega.reaberta', 'pr.parcial']);
/** As causas da parada, na ordem em que cada segundo parado escolhe a sua. */
export const CAUSAS_DE_PARADA: readonly string[] = Object.freeze(['dono', 'teto', 'emenda', ...MOTIVOS_ESPERA.map((m) => `espera:${m}`), 'pouso', 'sem_causa']);

type N = number | null;
export type Metricas = {
  entrega: string;
  sei: boolean;
  motivo: string | null;
  com_agente_s: N;
  fora_do_limite: { intervalos: N; s: N };
  parado_s: N;
  parado_por_causa: Record<string, N>;
  esperou_o_dono_s: N;
  rodadas: { tasks_aprovadas: N; rodadas_ate_aprovar: N; reprovadas_na_1a: N };
  aprovada_a_integrada: { tasks: N; s: N };
  reprovacoes: { total: N; sem_categoria: N; por_categoria: Record<string, N> };
};

type Obj = Record<string, unknown>;
const ehObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const dd = (e: Evento): Obj => (ehObj(e.dados) ? e.dados : {});
const tempo = (e: Evento): number => Date.parse(e.ts);

/** Cada campo com `null`: o "não sei" tem a forma de quem sabe, para o leitor nunca tropeçar numa chave que falta. */
function naoSei(entrega: string, motivo: string): Metricas {
  const nulos = (chaves: readonly string[]): Record<string, N> => Object.fromEntries(chaves.map((c) => [c, null]));
  return {
    entrega, sei: false, motivo, com_agente_s: null, fora_do_limite: { intervalos: null, s: null }, parado_s: null, parado_por_causa: nulos(CAUSAS_DE_PARADA), esperou_o_dono_s: null,
    rodadas: { tasks_aprovadas: null, rodadas_ate_aprovar: null, reprovadas_na_1a: null }, aprovada_a_integrada: { tasks: null, s: null },
    reprovacoes: { total: null, sem_categoria: null, por_categoria: nulos(CATEGORIAS_DE_ACHADO) },
  };
}

/** Evento repetido (o mesmo evento nos arquivos de 2 clones) conta 1 vez: chave (entrega, sessão, seq, ts, tipo); fica o 1º, na ordem. */
export function semRepetir<T extends { entrega: string; evento: Evento }>(itens: T[]): T[] {
  const vistos = new Set<string>();
  const saida: T[] = [];
  for (const item of itens) {
    const e = item.evento;
    const chave = JSON.stringify([item.entrega, e.sessao, e.seq, e.ts, e.tipo]);
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    saida.push(item);
  }
  return saida;
}

// ── intervalos: listas ordenadas e disjuntas de [início, fim) em milissegundos ───────────────────────────────────────────────

type Iv = [number, number];
function unir(ivs: Iv[]): Iv[] {
  const ordem = ivs.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const saida: Iv[] = [];
  for (const [a, b] of ordem) {
    const ult = saida[saida.length - 1];
    if (ult !== undefined && a <= ult[1]) ult[1] = Math.max(ult[1], b);
    else saida.push([a, b]);
  }
  return saida;
}
const tamanho = (ivs: Iv[]): number => ivs.reduce((soma, [a, b]) => soma + (b - a), 0);
const cortar = (ivs: Iv[], j: Iv): Iv[] => ivs.map(([a, b]) => [Math.max(a, j[0]), Math.min(b, j[1])] as Iv).filter(([a, b]) => b > a);
/** `x` sem o que `y` cobre (as duas já unidas). */
function menos(x: Iv[], y: Iv[]): Iv[] {
  const saida: Iv[] = [];
  for (const [a, b] of x) {
    let cursor = a;
    for (const [c, d] of y) {
      if (d <= cursor || c >= b) continue;
      if (c > cursor) saida.push([cursor, c]);
      cursor = Math.max(cursor, d);
    }
    if (cursor < b) saida.push([cursor, b]);
  }
  return saida;
}
/** O que `x` e `y` têm em comum (as duas já unidas). */
const cruzar = (x: Iv[], y: Iv[]): Iv[] => menos(x, menos(x, y));

// ── a medida ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const segundos = (ms: number): number => ms / 1000;
const menor = (xs: number[]): number => xs.reduce((a, b) => Math.min(a, b), Infinity);
const maior = (xs: number[]): number => xs.reduce((a, b) => Math.max(a, b), -Infinity);

function medirEntrega(entrega: string, eventos: unknown): Metricas {
  // o que não é lista não tem `.some`: lança aqui e `metricasDaEntrega` devolve o mesmo "não sei"
  if ((eventos as unknown[]).some((e) => !ehObj(e))) return naoSei(entrega, 'diário ilegível');
  const unicos = semRepetir((eventos as Evento[]).map((evento) => ({ entrega, evento }))).map((i) => i.evento);
  const ord = ordenar(unicos);
  if (!ord.ok) return naoSei(entrega, 'diário fora de ordem');
  const evs = ord.eventos;

  // a janela
  const inicios = evs.filter((e) => e.tipo === 'task.iniciada').map(tempo);
  const naPublicacao = evs.filter((e) => !PUBLICACAO.has(e.tipo)).map(tempo);
  // sem task iniciada o início é +Infinity e o fim -Infinity: a janela fica vazia (nenhum intervalo cabe nela) e toda medida é 0
  const janela: Iv = [menor(inicios), maior(naPublicacao)];
  const fim = janela[1];

  // por task: o agente, o teto, as rodadas e a aprovada até a integrada
  const porTask = new Map<string, Evento[]>();
  for (const e of evs) {
    if (!TIPOS_DE_TASK.includes(e.tipo)) continue;
    const task = dd(e).task;
    if (typeof task !== 'string') return naoSei(entrega, 'evento de task sem task');
    const lista = porTask.get(task) ?? [];
    lista.push(e);
    porTask.set(task, lista);
  }
  const curtos: Iv[] = [];
  const longos: Iv[] = [];
  const tetos: { iv: Iv; dono: boolean }[] = [];
  let tasksAprovadas = 0;
  let rodadasAteAprovar = 0;
  let reprovadasNa1a = 0;
  let integradas = 0;
  let integradasMs = 0;
  for (const lista of porTask.values()) {
    let aberto: number | null = null;
    let antes: EstadoTask = 'pendente';
    let tetoDesde: number | null = null;
    let aprovadaDesde: number | null = null;
    let aprovadaRodada: number | null = null;
    for (let i = 0; i < lista.length; i++) {
      const e = lista[i];
      const estado = estadoDe(lista.slice(0, i + 1));
      if ('invalido' in estado) return naoSei(entrega, 'a tabela de task recusa a sequência do diário');
      const depois = estado.estado;
      const ts = tempo(e);
      const d = dd(e);
      if (e.tipo === 'task.iniciada') {
        aberto = ts;
      } else if (e.tipo === 'task.concluida' || e.tipo === 'review.veredito') {
        if (aberto !== null && ts >= aberto) (ts - aberto > LIMITE_MS ? longos : curtos).push([aberto, ts]);
        aberto = null;
      } else {
        // qualquer outro evento de task (a retomada, o bloqueio, o corte, a integração) abandona a tentativa que ficou aberta: ela não conta
        aberto = null;
      }
      if (depois === 'no_teto' && antes !== 'no_teto') {
        tetoDesde = ts;
      } else if (antes === 'no_teto' && depois !== 'no_teto' && tetoDesde !== null) {
        tetos.push({ iv: [tetoDesde, ts], dono: (e.tipo === 'task.reaberta' || e.tipo === 'task.fora') && d.origem === 'dono' });
        tetoDesde = null;
      }
      if (e.tipo === 'review.veredito' && antes !== 'no_teto') {
        if (d.veredito === 'APROVADO') aprovadaRodada = estado.rodada;
        else if (d.rodada === 1) reprovadasNa1a++;
      }
      if (antes === 'aprovada' && depois === 'concluida') aprovadaRodada = null;
      if (depois === 'aprovada' && antes !== 'aprovada') {
        aprovadaDesde = ts;
      } else if (antes === 'aprovada' && depois === 'integrada' && aprovadaDesde !== null) {
        // `aprovadaDesde` não precisa zerar ao sair da aprovação: só se chega a `integrada` de `aprovada`, e toda entrada em `aprovada` o refaz
        integradas++;
        integradasMs += Math.max(0, ts - aprovadaDesde);
      }
      antes = depois;
    }
    // o agente ainda em voo no fim da janela conta até o fim dela (o diário não vê além do último evento); acima de 3 h vai ao fora do limite
    if (aberto !== null) (fim - aberto > LIMITE_MS ? longos : curtos).push([aberto, fim]);
    if (tetoDesde !== null) tetos.push({ iv: [tetoDesde, fim], dono: false });
    if (aprovadaRodada !== null) {
      tasksAprovadas++;
      rodadasAteAprovar += aprovadaRodada;
    }
  }

  // do diário inteiro: item do dono, emenda, pouso, espera, categorias
  // o item do dono vem do núcleo (`duvidasDoDono`), lido depois de cada evento: o item que aparece abre, o que some fecha; nenhuma regra de abertura ou fechamento é copiada aqui
  const donoAberto = new Map<string, number>();
  const emendaAberta = new Map<number, number>();
  const itensDoDono: Iv[] = [];
  const emendas: { iv: Iv; dono: boolean }[] = [];
  const pousos: Iv[] = [];
  let pousoDesde: number | null = null;
  const esperasAbertas = new Map<string, { a: number; ate: number; motivo: string }>();
  const esperas = new Map<string, Iv[]>(MOTIVOS_ESPERA.map((m) => [m, []]));
  const porCategoria: Record<string, number> = Object.fromEntries(CATEGORIAS_DE_ACHADO.map((c) => [c, 0]));
  const comCategoria = new Set<string>();
  const reprovados: string[] = [];
  const chaveDaEspera = (d: Obj): string => `${String(d.motivo)}\u0000${typeof d.task === 'string' ? d.task : ''}`;
  const fecharEspera = (chave: string, ts: number): void => {
    const x = esperasAbertas.get(chave);
    if (x === undefined) return;
    (esperas.get(x.motivo) as Iv[]).push([x.a, Math.min(x.ate, ts)]);
    esperasAbertas.delete(chave);
  };
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    const d = dd(e);
    const ts = tempo(e);
    const valida = formaInvalida(e.tipo, e.dados) === null;
    const doDonoAgora = new Set(duvidasDoDono(evs.slice(0, i + 1)).map((x) => x.id));
    for (const [id, a] of donoAberto) {
      if (doDonoAgora.has(id)) continue;
      itensDoDono.push([a, ts]);
      donoAberto.delete(id);
    }
    for (const id of doDonoAgora) if (!donoAberto.has(id)) donoAberto.set(id, ts);
    switch (e.tipo) {
      case 'emenda.proposta':
        if (valida && e.sessao === SESSAO_EMENDAS) emendaAberta.set(e.seq, ts);
        break;
      case 'spec.emendada':
      case 'emenda.rejeitada': {
        const a = valida ? emendaAberta.get(d.proposta_seq as number) : undefined;
        if (a === undefined) break;
        emendas.push({ iv: [a, ts], dono: d.origem === 'dono' });
        emendaAberta.delete(d.proposta_seq as number);
        break;
      }
      case 'sessao.pouso':
        if (pousoDesde === null) pousoDesde = ts;
        break;
      case 'sessao.retomada':
        if (pousoDesde !== null) {
          pousos.push([pousoDesde, ts]);
          pousoDesde = null;
        }
        break;
      case 'espera.declarada': {
        // a MESMA leitura do núcleo: a declaração que ele não lê (forma, prazo no passado, acima de 4 h) não vale aqui também
        // (é ESTA declaração a que o núcleo lê: o mesmo motivo e o mesmo prazo; a vigente da chave pode ser outra, anterior. A task não entra: a mesma espera de outra task tem o mesmo motivo e o mesmo prazo e já cobre o intervalo)
        const vale = esperasVigentes(evs.slice(0, i + 1), e.ts).some((v) => v.motivo === d.motivo && v.ate === d.ate);
        if (!vale) break;
        const chave = chaveDaEspera(d);
        fecharEspera(chave, ts);
        esperasAbertas.set(chave, { a: ts, ate: Date.parse(d.ate as string), motivo: d.motivo as string });
        break;
      }
      case 'espera.encerrada':
        if (valida) fecharEspera(chaveDaEspera(d), ts);
        break;
      case 'review.categorias':
        if (!valida) break;
        comCategoria.add(`${String(d.task)}:${String(d.rodada)}`);
        for (const c of d.categorias as string[]) porCategoria[c]++;
        break;
      case 'review.veredito':
        if (d.veredito === 'REPROVADO') reprovados.push(`${String(d.task)}:${String(d.rodada)}`);
        break;
      default:
        break;
    }
  }
  for (const a of donoAberto.values()) itensDoDono.push([a, fim]);
  for (const a of emendaAberta.values()) emendas.push({ iv: [a, fim], dono: false });
  if (pousoDesde !== null) pousos.push([pousoDesde, fim]);
  for (const x of esperasAbertas.values()) (esperas.get(x.motivo) as Iv[]).push([x.a, Math.min(x.ate, fim)]);

  // o tempo com agente, o fora do limite e o parado, que se reparte em causas (cada segundo numa só)
  const comAgente = unir(cortar(curtos, janela));
  const foraDoLimite = menos(unir(cortar(longos, janela)), comAgente);
  const parado = menos(unir([janela]), unir([...comAgente, ...foraDoLimite]));
  const conjuntos: [string, Iv[]][] = [
    ['dono', itensDoDono], ['teto', tetos.map((x) => x.iv)], ['emenda', emendas.map((x) => x.iv)],
    ...MOTIVOS_ESPERA.map((m): [string, Iv[]] => [`espera:${m}`, esperas.get(m) as Iv[]]), ['pouso', pousos],
  ];
  let resto = parado;
  const porCausa: Record<string, number> = {};
  for (const [nome, ivs] of conjuntos) {
    const parte = cruzar(resto, unir(cortar(ivs, janela)));
    porCausa[nome] = segundos(tamanho(parte));
    resto = menos(resto, parte);
  }
  porCausa.sem_causa = segundos(tamanho(resto));
  const doDono = unir(cortar([...itensDoDono, ...tetos.filter((x) => x.dono).map((x) => x.iv), ...emendas.filter((x) => x.dono).map((x) => x.iv)], janela));

  return {
    entrega, sei: true, motivo: null,
    com_agente_s: segundos(tamanho(comAgente)),
    fora_do_limite: { intervalos: longos.length, s: segundos(tamanho(foraDoLimite)) },
    parado_s: segundos(tamanho(parado)),
    parado_por_causa: porCausa,
    esperou_o_dono_s: segundos(tamanho(cruzar(parado, doDono))),
    rodadas: { tasks_aprovadas: tasksAprovadas, rodadas_ate_aprovar: rodadasAteAprovar, reprovadas_na_1a: reprovadasNa1a },
    aprovada_a_integrada: { tasks: integradas, s: segundos(integradasMs) },
    reprovacoes: { total: reprovados.length, sem_categoria: reprovados.filter((k) => !comCategoria.has(k)).length, por_categoria: porCategoria },
  };
}

/** As métricas de UMA entrega. `eventos` é a lista lida do diário (ou `null` se o diário não se lê). Nunca lança: o que não se mede sai "não sei". */
export function metricasDaEntrega(entrega: string, eventos: unknown): Metricas {
  try {
    return medirEntrega(entrega, eventos);
  } catch {
    return naoSei(entrega, 'diário ilegível');
  }
}

// ── o texto ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Duração em português: horas, minutos e (só abaixo de 1 h) segundos. Só se chama com `sei: true`, em que toda medida é número. */
function duracao(s: N): string {
  const total = Math.round(s as number);
  const h = Math.floor(total / 3600);
  const min = Math.floor((total % 3600) / 60);
  const seg = total % 60;
  const partes = [h > 0 ? `${h} h` : '', min > 0 ? `${min} min` : '', seg > 0 && h === 0 ? `${seg} s` : ''].filter((p) => p !== '');
  return partes.length === 0 ? '0 s' : partes.join(' ');
}
const quant = (n: N, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
const ROTULO_DA_CAUSA = (causa: string): string => (causa === 'sem_causa' ? 'sem causa' : causa.startsWith('espera:') ? `espera por ${causa.slice('espera:'.length)}` : causa);

/** O que o dono lê (`loop.mjs metricas` sem `--json`): uma entrega por bloco, "não sei" onde a medida é `null`. */
export function textoDasMetricas(lista: Metricas[]): string {
  if (lista.length === 0) return 'nenhuma entrega com diário';
  return lista.map((m) => {
    if (!m.sei) return `${m.entrega}: não sei (${m.motivo})`;
    const porCategoria = Object.entries(m.reprovacoes.por_categoria).filter(([, n]) => (n as number) > 0).map(([c, n]) => `${c} ${n}`);
    return [
      m.entrega,
      `  com agente: ${duracao(m.com_agente_s)}`,
      `  fora do limite de ${duracao(LIMITE_COM_AGENTE_S)}: ${quant(m.fora_do_limite.intervalos, 'intervalo', 'intervalos')}, ${duracao(m.fora_do_limite.s)}`,
      `  parado: ${duracao(m.parado_s)}`,
      ...Object.entries(m.parado_por_causa).map(([c, s]) => `    ${ROTULO_DA_CAUSA(c)}: ${duracao(s)}`),
      `  esperou o dono: ${duracao(m.esperou_o_dono_s)}`,
      `  rodadas até aprovar: ${m.rodadas.rodadas_ate_aprovar} (${quant(m.rodadas.tasks_aprovadas, 'task aprovada', 'tasks aprovadas')}); reprovadas na 1ª rodada: ${m.rodadas.reprovadas_na_1a}`,
      `  de aprovada a integrada: ${duracao(m.aprovada_a_integrada.s)} (${quant(m.aprovada_a_integrada.tasks, 'task', 'tasks')})`,
      `  reprovações: ${m.reprovacoes.total} (sem categoria: ${m.reprovacoes.sem_categoria})${porCategoria.length === 0 ? '' : `; ${porCategoria.join(', ')}`}`,
    ].join('\n');
  }).join('\n');
}
