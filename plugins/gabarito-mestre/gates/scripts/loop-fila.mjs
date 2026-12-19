/**
 * A fila do orquestrador no CLI (GM-31 T6; REQ-FIL-1): `fila listar`, `fila resolver`, o estado local dos turnos e a `filaDaRaiz` que o `proxima`, o Stop e o
 * painel leem. As dependências de `loop.mjs` vêm injetadas (`{ c, plano, gravar, Falha, ... }`): este módulo não importa `loop.mjs`.
 *
 *   loop.mjs fila listar [--vivos <n>]                       ⇒ {itens, revisao}
 *   loop.mjs fila resolver <sessao>:<seq> --resultado <t>    ⇒ grava `fila.resolvida`; só item do orquestrador
 *
 * ESTADO LOCAL. `.harness/contexto/fila.<entrega>.json` `{turno, itens: {<id>: <turno em que o item saiu pela 1ª vez>}}`, na raiz principal, por temporário e
 * rename. `turno` anda 1 por turno encerrado (`marcarTurno`, que o Stop chama); o `proxima` só anota os itens que devolveu em `resolver` e tira os que a
 * Sombra já está tratando (pergunta feita com agente vivo conta como tratamento). Ausente ou ilegível ⇒ turno 0 e nada visto, logo nada suspende. Sem item
 * na fila nada é gravado e o arquivo não nasce; `marcarTurno` também não o cria (sem item visto, não há o que medir).
 */
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { recusaCanario } from '../dist/diario.js';
import { deveGravarFalha, filaDe } from '../dist/fila.js';
import { formaInvalida, ITEM_RE } from '../dist/formas.js';
import { ordenar } from '../dist/loop.js';
import { projetarDecisoes } from '../dist/sombra.js';

const USO = 'uso: loop.mjs fila listar [--vivos <n>] | fila resolver <sessao>:<seq> --resultado <texto> [--entrega GM-10]';
const NUM_RE = /^(0|[1-9]\d{0,14})$/;
const ESTADO_MAX = 64 * 1024;
const REVISAO_TEXTO_MAX = 300;

// ── estado dos turnos ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const caminhoDoEstado = (raiz, entrega) => join(raiz, '.harness', 'contexto', `fila.${entrega}.json`);
const inteiro = (n) => Number.isSafeInteger(n) && n >= 0;
const ehObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * `{turno, itens, existe, ok}`. Ausente ⇒ `existe: false`. Ilegível (não regular, grande demais, não JSON, fora da forma) ⇒ `existe: true, ok: false`, com turno 0 e
 * nenhum item visto: nunca suspende por um arquivo que não se lê.
 */
export function lerEstado(raiz, entrega) {
  const ilegivel = { turno: 0, itens: {}, existe: true, ok: false };
  const arq = caminhoDoEstado(raiz, entrega);
  let st;
  try { st = lstatSync(arq); } catch (e) { return e.code === 'ENOENT' ? { turno: 0, itens: {}, existe: false, ok: true } : ilegivel; }
  if (!st.isFile() || st.size > ESTADO_MAX) return ilegivel;
  let j;
  try { j = JSON.parse(readFileSync(arq, 'utf8')); } catch { return ilegivel; }
  if (!ehObj(j) || !inteiro(j.turno) || !ehObj(j.itens)) return ilegivel;
  for (const [id, n] of Object.entries(j.itens)) if (!ITEM_RE.test(id) || !inteiro(n) || n > j.turno) return ilegivel;
  return { turno: j.turno, itens: { ...j.itens }, existe: true, ok: true };
}

function gravarEstado(raiz, entrega, estado) {
  const arq = caminhoDoEstado(raiz, entrega);
  mkdirSync(join(raiz, '.harness', 'contexto'), { recursive: true });
  const tmp = `${arq}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify({ turno: estado.turno, itens: estado.itens })}\n`);
    renameSync(tmp, arq);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* o temporário nem nasceu */ }
    throw e;
  }
}

/** Soma 1 ao turno do estado da fila (o Stop, a cada turno com o loop de pé). Sem arquivo legível não há item visto: nada a medir, nada é criado. Nunca lança. */
export function marcarTurno(raiz, entrega) {
  try {
    const e = lerEstado(raiz, entrega);
    if (!e.existe || !e.ok) return null;
    gravarEstado(raiz, entrega, { turno: e.turno + 1, itens: e.itens });
    return e.turno + 1;
  } catch { return null; }
}

const ehDoOrquestrador = (i) => i.tipo !== 'mensagem' && (i.responsavel === 'orquestrador' || i.responsavel === 'sombra');

/**
 * O que o `proxima` devolveu à fila, para o turno seguinte: com `resolver`, os ids que ele mostrou (cada um com o turno da 1ª vez); com todos os itens da Sombra
 * já aguardando (pergunta feita, agente vivo), nenhum (tratar zera a contagem). Qualquer outra ação (pouso, integração) não mexe. Devolve um aviso se não gravou.
 */
export function registrarVistos(c, itens, acao) {
  try {
    const daFila = (Array.isArray(itens) ? itens : []).filter(ehDoOrquestrador);
    let manter;
    if (acao?.tipo === 'resolver') manter = acao.itens.map((i) => i.id);
    else if (daFila.length > 0 && daFila.every((i) => i.aguardando)) manter = [];
    else return null;
    const atual = lerEstado(c.raiz, c.entrega);
    const novos = {};
    for (const id of manter) novos[id] = atual.itens[id] ?? atual.turno;
    if (atual.ok && isDeepStrictEqual(atual.itens, novos)) return null;
    gravarEstado(c.raiz, c.entrega, { turno: atual.turno, itens: novos });
    return null;
  } catch (e) {
    return `estado da fila não gravado (${e?.code ?? e?.message ?? 'erro'}): sem ele a suspensão das tasks novas não conta`;
  }
}

// ── a fila ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Pergunta já feita à Sombra e ainda sem decisão nem falha conta como tratamento, com ou sem agente vivo e na conversa que for (a consulta registrada para o item,
 * não a etapa). A "última consulta" é a última no tempo (`ordenar`, a ordem que `deveGravarFalha` usa por dentro), nunca a última da lista: o diário é lido por nome de
 * arquivo. Depois de `sombra.falhou` ainda não refeito, com decisão a executar (uma consulta gravada depois dela, a do cache, não reabre a pergunta) ou sem ordem de
 * tempo provada, não há pergunta aberta e o item segue sem tratamento.
 */
export function consultaAberta(eventos, i) {
  if (i.responsavel !== 'sombra' || i.etapa === 'executar') return false;
  const ord = ordenar(Array.isArray(eventos) ? eventos : []);
  // Sem ordem provada `ord.eventos` não existe; `deveGravarFalha` (que também ordena) já devolve false nesse caso.
  const consultas = (ord.ok ? ord.eventos : []).filter((e) => e?.tipo === 'fila.consultada' && e.dados?.item === i.id && formaInvalida(e.tipo, e.dados) === null);
  const hash = consultas.at(-1)?.dados?.pergunta_hash;
  return typeof hash === 'string' && deveGravarFalha(eventos, i.id, hash);
}

/**
 * Os itens abertos e se as tasks novas ficam suspensas: item do orquestrador ou da Sombra, ainda sem tratamento (não `aguardando`), que o `proxima` já mostrou em
 * turno anterior. Só lê: quem anota o que foi mostrado é o `proxima` (`registrarVistos`); o Stop e o painel leem a mesma conta sem mexer nela.
 * `hashDoTeto(task)` é o da pergunta de liberação de hoje (`hashDaLiberacao`, de `loop.mjs`).
 */
export function filaDaRaiz({ c, plano, eventos, cfgLote, vivos, hashDoTeto }) {
  const itens = filaDe(plano, eventos, {
    liberaTeto: cfgLote?.liberaTeto === true,
    julgaEmendas: cfgLote?.julgaEmendas === true,
    vivos: Number.isInteger(vivos) && vivos > 0 ? vivos : 0,
    sessao: typeof c.sessaoDoContexto === 'string' ? c.sessaoDoContexto : null,
    hashDoTeto,
  });
  const estado = lerEstado(c.raiz, c.entrega);
  const semTratamento = itens.filter((i) => ehDoOrquestrador(i) && !i.aguardando && !consultaAberta(eventos, i) && Number.isInteger(estado.itens[i.id]) && estado.itens[i.id] < estado.turno);
  const suspender = semTratamento.length > 0;
  return { itens, suspender, turno: estado.turno };
}

// ── o que o orquestrador fez pelo dono ────────────────────────────────────────────────────────────────────────────────────────

const corta = (t, max) => { const cs = [...String(t)]; return cs.length > max ? `${cs.slice(0, max - 1).join('')}…` : cs.join(''); };
const umaLinha = (t, max) => corta(String(t).replace(/[\s\u0080-\u009f]+/g, ' ').trim(), max);

/**
 * A lista de revisão: `fila.resolvida` (o orquestrador), `duvida.recategorizada` e as decisões vigentes da Sombra que decidiram algo (a que devolveu
 * `fora_da_regra` não decidiu). O registro diz `orquestrador` ou `Sombra`, nunca `dono` (D14). `reverter` é o comando que desfaz; nenhum dos três tem um: `null`.
 * Mais antigo primeiro.
 */
export function revisaoDe(eventos) {
  const saida = [];
  const lista = Array.isArray(eventos) ? eventos : [];
  for (const e of lista) {
    if (e?.tipo !== 'fila.resolvida' && e?.tipo !== 'duvida.recategorizada') continue;
    if (formaInvalida(e.tipo, e.dados) !== null) continue;
    const id = `${e.sessao}:${e.seq}`;
    if (e.tipo === 'fila.resolvida') saida.push({ tipo: e.tipo, quem: 'orquestrador', id, quando: e.ts, item: e.dados.item, o_que: umaLinha(e.dados.resultado, REVISAO_TEXTO_MAX), reverter: null });
    else saida.push({ tipo: e.tipo, quem: 'Sombra', id, quando: e.ts, item: e.dados.duvida, o_que: `a Sombra recategorizou a dúvida ${e.dados.duvida} como ${e.dados.categoria}`, reverter: null });
  }
  let decisoes = [];
  try { decisoes = [...projetarDecisoes(lista).values()]; } catch { /* diário que não projeta: sem decisões na lista */ }
  for (const d of decisoes) {
    if (d.fora_da_regra === true) continue;
    saida.push({
      tipo: 'decisao.sombra', quem: 'Sombra', id: `${d.sessao}:${d.seq}`, quando: d.ts, hash: d.hash,
      ancora: d.req !== undefined ? d.req : d.task !== undefined ? `task:${d.task}` : null, o_que: umaLinha(d.resposta, REVISAO_TEXTO_MAX), reverter: null,
    });
  }
  return saida.map((x, i) => ({ x, i })).sort((a, b) => (a.x.quando < b.x.quando ? -1 : a.x.quando > b.x.quando ? 1 : a.i - b.i)).map(({ x }) => x);
}

// ── os subcomandos ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const uso = (Falha, msg) => new Falha('uso', `${msg}. ${USO}`, {}, 2);

/** A forma de `fila`: o subcomando já veio primeiro (`lerArgs`). Uso errado sai 2 antes de abrir plano ou diário. */
export function formaDoComando(Falha, pos, flags) {
  const [sub] = pos;
  if (sub === 'listar') {
    if (pos.length !== 1) throw uso(Falha, 'fila listar não tem argumento posicional');
    if (Object.hasOwn(flags, 'resultado')) throw uso(Falha, '--resultado só vale em fila resolver');
    if (flags.vivos !== undefined && !NUM_RE.test(flags.vivos)) throw new Falha('argumento_invalido', `--vivos "${flags.vivos}": esperado inteiro >= 0`);
    return { sub, vivos: flags.vivos === undefined ? 0 : Number(flags.vivos) };
  }
  if (pos.length !== 2) throw uso(Falha, 'fila resolver espera 1 id de item (<sessao>:<seq>)');
  if (Object.hasOwn(flags, 'vivos')) throw uso(Falha, '--vivos só vale em fila listar');
  if (!Object.hasOwn(flags, 'resultado')) throw uso(Falha, 'fila resolver exige --resultado');
  const resultado = String(flags.resultado).replace(/[\s\u0080-\u009f]+/g, ' ').trim();
  if (resultado === '') throw new Falha('argumento_invalido', '--resultado vazio: diga o que foi feito');
  const invalida = formaInvalida('fila.resolvida', { item: pos[1], resultado });
  if (invalida !== null) throw new Falha('argumento_invalido', `${invalida}; nada foi gravado`);
  const padrao = recusaCanario(resultado);
  if (padrao !== null) throw new Falha('segredo_no_resultado', `--resultado casa o canário de segredo (${padrao}); nada foi gravado`);
  return { sub, item: pos[1], resultado };
}

/** `fila listar`: `{itens, revisao}`. `filaDaRaiz(eventos, vivos)` é a de `loop.mjs`. */
export function listar({ c, eventos, filaDaRaiz: fila }, forma) {
  const { itens } = fila(eventos, forma.vivos);
  return { entrega: c.entrega, itens, revisao: revisaoDe(eventos) };
}

/**
 * `fila resolver <id> --resultado <t>`: só o item do orquestrador. O do dono sai por resposta dele; o da Sombra, pela decisão dela, ligada à pergunta; a
 * mensagem do dono, por `aprendizado`. Recusa sem gravar, e o erro diz quem fecha e como.
 */
export function resolver({ c, plano, eventos, filaDaRaiz: fila, gravar, Falha }, forma) {
  const { itens } = fila(eventos, 0);
  const item = itens.find((i) => i.id === forma.item);
  if (item === undefined) throw new Falha('item_inexistente', `o item ${forma.item} não está na fila (já fechado, ou id errado): rode \`fila listar\`; nada foi gravado`);
  if (item.responsavel !== 'orquestrador') {
    if (item.responsavel === 'dono') {
      throw new Falha('item_do_dono', `o item ${item.id} é do dono: só a resposta dele o fecha (${item.fecha}); o orquestrador não o resolve; nada foi gravado`, { fecha: item.fecha, responsavel: item.responsavel });
    }
    throw new Falha('item_da_sombra', `o item ${item.id} é da Sombra: ela o fecha pela decisão ligada à pergunta (${item.fecha}); siga o comando dele; nada foi gravado`, {
      fecha: item.fecha, responsavel: item.responsavel, comando: item.comando, etapa: item.etapa,
    });
  }
  if (item.tipo === 'mensagem') {
    throw new Falha('item_de_mensagem', `o item ${item.id} é mensagem do dono: fecha com \`aprendizado\` ou \`aprendizado nada\` (${item.fecha}), não com fila resolver; nada foi gravado`, { fecha: item.fecha });
  }
  const evento = gravar(c, plano, 'fila.resolvida', { item: item.id, resultado: forma.resultado });
  return { evento, entrega: c.entrega, tasks: item.tasks };
}
