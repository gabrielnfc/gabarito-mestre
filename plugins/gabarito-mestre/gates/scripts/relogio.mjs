#!/usr/bin/env node
/**
 * Relógio sem modelo (GM-34 T8, REQ-REL-1): a cada minuto o mod roda `relogio.mjs volta`, e a volta diz se é hora de abrir um turno. Nenhuma volta chama o modelo.
 *
 *   relogio.mjs volta   stdin `{agentes, propria, ocupada, fim: {ms, falhou}}`; stdout `{ok, ativo, fala, abrir, avisar, linhas}`; rc 1 com `ok: false`
 *     agentes  a lista de agentes do mod; ausente ou `null` (a lista falhou) conta 1 vivo
 *     propria  o id da sessão            ocupada  turno em curso, pouso ou fechamento do turno
 *     fim      o fim do último turno do principal; ausente vale como "não falhou"
 *
 * Quem fala é a dona gravada no diário (`dados.dono` do último `task.iniciada` ou `task.assumida`), julgada por `leituraDaDona`; nunca o `sessao` do evento, que o CLI grava como `loop`.
 * Sem dona ninguém fala; com ela morta, qualquer sessão. O que dizer é a ação do Stop (`situacaoDoStop`) ou a parada aberta, que fura espera, pausa do orquestrador, agente vivo e teste em curso.
 *
 * A memória é 1 ficha por turno aberto, criada com `criarExclusivo` e nunca alterada: `.harness/contexto/relogio/<entrega>.<acao|parada-hash>.<versao>.<n>.json` = `{em}`.
 * A versão é o estado do diário, nunca a ação: leitura de contexto que oscila não reabre nada. Volta que cala não cria nem apaga ficha.
 * O prazo entre fichas da mesma chave é `prazoDaFicha`: no máximo 8 turnos em 24 h, e nunca mais de 6 h de silêncio.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { dirEntrega, lerEstrito } from '../dist/diario.js';
import { entregaPublicada, raizPorFs, temOnboarding } from '../dist/guarda.js';
import { TIPOS_DE_TASK, donaDaTask, esperasVigentes, linhasDeProgresso, ordenar } from '../dist/loop.js';
import { validarPlano } from '../dist/plano.js';
import { vivosDe } from '../dist/pouso.js';
import { idDaBranch } from '../dist/trilha.js';
import { criarExclusivo, dirDeEstado, podeTrabalhar, processoDaSessao, semVaga, tabelaDeProcessos } from '../dist/vaga.js';
import { lerConta, viva } from '../lib/agentes.mjs';
import { ehEntrypoint } from '../lib/cli.mjs';
import { idPadraoDe } from '../lib/config.mjs';
import { branchAtual } from '../lib/git.mjs';
import { estadoDaPausa } from '../lib/pausa.mjs';
import { gravarBatida, pastaDoRelogio } from '../lib/relogio-batida.mjs';
import { donoDaMarca, lerMarca, projetoDe } from '../lib/restauro.mjs';
import { leituraDaDona, noCheckoutDe } from './loop-dono.mjs';
import { rodarProcesso } from './loop-vaga.mjs';
import { ondeLerAEntrega, situacaoDoStop } from './stop-loop.mjs';

const MIN = 60_000;
const HORA = 60 * MIN;
/** O espaço depois da ficha n quando o último turno falhou; da 5ª em diante, `REPETE_MS`. */
const FALHA_MS = [5 * MIN, 15 * MIN, 60 * MIN, 120 * MIN];
/** O espaço depois das 2 primeiras fichas; da 3ª em diante, `REPETE_MS`. */
const INICIO_MS = 2 * HORA;
const REPETE_MS = 6 * HORA;
/** A ficha que avisa o dono. */
const FICHA_DO_AVISO = 3;
/** Quanto tempo depois do último progresso outra sessão ocupada no checkout cala: `busy` também é o que aparece com um shell em segundo plano (medido). */
const OUTRA_OCUPADA_MS = 2 * HORA;
const FICHA_VELHA_MS = 7 * 24 * HORA;
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const FICHA_RE = /^(.+)\.(acao|parada-[0-9a-f]{12})\.(\d+)\.(\d+)\.json$/;

/** Texto do diário ou do plano em linha de prompt: só letras, números e pontuação mansa, tamanho limitado. */
const limpo = (s) => String(s).replace(/[^\p{L}\p{N}._:/\- ]/gu, '?').slice(0, 60);

// ─────────────────────────────────────────────────────────────── regras puras (`eventos` já em ordem)

/** A dona da entrega: a do último `task.iniciada` ou `task.assumida`, de qualquer task. */
function donaDaEntrega(eventos) {
  const e = eventos.findLast((x) => x.tipo === 'task.iniciada' || x.tipo === 'task.assumida');
  return e === undefined ? null : donaDaTask(eventos, e.dados.task);
}

/** Esta sessão fala? A própria dona (também depois do `/clear`) ou, com a dona morta, qualquer uma. `minha`: o processo desta sessão. */
export function quemFala(eventos, sessao, minha, tabela) {
  const { situacao } = leituraDaDona(donaDaEntrega(eventos), sessao ?? undefined, minha, tabela);
  return situacao !== 'viva' && situacao !== 'sem_dono';
}

/** Os dados do `loop.parar` sem evento de task depois dele (a mesma regra do Stop), ou `null`. */
function paradaAberta(eventos) {
  const i = eventos.findLastIndex((e) => e.tipo === 'loop.parar');
  return i < 0 || eventos.slice(i + 1).some((e) => TIPOS_DE_TASK.includes(e.tipo)) ? null : eventos[i].dados;
}

/**
 * O `parar` calculado que vale como parada, ou `null`. Ficam de fora o que o Stop cala, a base alta (é do contexto da conversa, não do loop) e o `nao_conseguiu` com agente vivo:
 * o Stop calcula com 0 vivos, e a task em que um agente trabalha não está órfã.
 */
function paradaCalculada({ acao, calada, vivos }) {
  if (acao?.tipo !== 'parar' || calada || acao.motivo === 'contexto_base_alto' || (acao.motivo === 'nao_conseguiu' && vivos > 0)) return null;
  return acao;
}

const devolvidaAoDono = (eventos) => eventos.findLastIndex((e) => e.tipo === 'entrega.devolvida') > eventos.findLastIndex((e) => e.tipo === 'entrega.inicio');

/** A ação em texto. Item da fila (`resolver`) não tem `task`: tem `id`. */
function textoDaAcao(a) {
  const alvos = Array.isArray(a.itens) ? a.itens.map((i) => `${limpo(i.task ?? i.id)}${i.papel ? ` (${limpo(i.papel)})` : ''}`)
    : Array.isArray(a.tasks) ? a.tasks.map(limpo) : typeof a.task === 'string' ? [limpo(a.task)] : [];
  return `${a.tipo}${alvos.length > 0 ? ` ${alvos.join(', ')}` : ''}`;
}

/**
 * O que há para dizer nesta volta, antes do prazo: `{classe, versao, linhas}` ou `null` (cala).
 * `f`: `{entrega, eventos, agoraMs, acao, calada, pausa, ocupada, vivos, teste, outroConta}`; `pausa` é o autor dela (`dono`, `orquestrador`) ou `null`; `outroConta`: outro checkout tem plano que ainda conta, e a entrega devolvida ao dono
 * com o plano lido fechado não acabou.
 */
export function oQueDizer(f) {
  if (f.pausa === 'dono' || f.ocupada) return null;
  const versao = linhasDeProgresso(f.eventos);
  const linhas = (oQue) => [
    `${limpo(f.entrega)}: ${oQue}. Rode \`loop.mjs proxima\` e siga o que ele devolver.`,
    'Antes de agir, confira se outra sessão assumiu a entrega.',
  ];
  const parada = paradaAberta(f.eventos) ?? paradaCalculada(f);
  if (parada !== null) {
    const chave = createHash('sha256').update(JSON.stringify([parada.motivo, parada.task ?? null])).digest('hex').slice(0, 12);
    return { classe: `parada-${chave}`, versao, linhas: linhas(`o loop parou por ${limpo(parada.motivo)}${parada.task === undefined ? '' : ` (task ${limpo(parada.task)})`}`) };
  }
  if (f.pausa !== null || f.vivos > 0 || f.teste) return null;
  if (f.acao === null || f.calada || f.acao.tipo === 'parar' || (f.outroConta !== true && (f.acao.tipo === 'concluir' && devolvidaAoDono(f.eventos)))) return null;
  // a espera que vence ou é encerrada sobe a versão uma vez
  const acabadas = f.eventos.filter((e) => e.tipo === 'espera.declarada').length - esperasVigentes(f.eventos, new Date(f.agoraMs).toISOString()).length;
  return { classe: 'acao', versao: versao + acabadas, linhas: linhas(`há ação pronta: ${textoDaAcao(f.acao)}`) };
}

/**
 * O que dizer quando não há plano a ler porque a entrega está em 2 ou mais checkouts (ou o git não disse onde o plano está): o aviso do Stop, uma vez por texto (a classe é o hash dele) e pelo espaço das fichas.
 * `f`: `{entrega, eventos, aviso, ocupada, pausa}`. Cala com a pausa do dono ou a sessão ocupada, como `oQueDizer`.
 */
export function oQueDizerDoPlano(f) {
  if (f.pausa === 'dono' || f.ocupada || typeof f.aviso !== 'string' || f.aviso === '') return null;
  const classe = `parada-${createHash('sha256').update(f.aviso).digest('hex').slice(0, 12)}`;
  return { classe, versao: linhasDeProgresso(f.eventos), linhas: [`${limpo(f.entrega)}: ${f.aviso.replace(/[\r\n\t]+/g, ' ').slice(0, 600)}. Nenhum plano foi lido; resolva os checkouts antes de seguir.`] };
}

/** O espaço mínimo depois da ficha `n` da mesma chave e versão. */
export const prazoDaFicha = (n, falhou) => (falhou ? FALHA_MS[n - 1] ?? REPETE_MS : n < FICHA_DO_AVISO ? INICIO_MS : REPETE_MS);

/** A ficha a criar agora, ou `null` se ainda não é hora. `fichas`: `[{classe, versao, n, em}]` da entrega. Ficha com hora no futuro cala. */
export function fichaDevida({ classe, versao: lida }, fichas, fim, agoraMs) {
  const daClasse = fichas.filter((x) => x.classe === classe);
  const versao = Math.max(lida, ...daClasse.map((x) => x.versao));
  const ultima = daClasse.filter((x) => x.versao === versao).sort((a, b) => a.n - b.n).at(-1);
  if (ultima === undefined) return { classe, versao, n: 1 };
  const falhou = fim?.falhou === true && fim.ms >= ultima.em;
  return agoraMs - ultima.em < prazoDaFicha(ultima.n, falhou) ? null : { classe, versao, n: ultima.n + 1 };
}

/** O instante do último progresso: o do evento em que `linhasDeProgresso` chega ao total de agora (a contagem não diminui ao longo do diário). */
export function ultimoProgresso(eventos) {
  const total = linhasDeProgresso(eventos);
  let de = 0;
  let ate = eventos.length;
  while (de < ate) {
    const meio = (de + ate) >> 1;
    if (linhasDeProgresso(eventos.slice(0, meio)) < total) de = meio + 1; else ate = meio;
  }
  return Date.parse(eventos[de - 1]?.ts);
}

/**
 * As sessões do `claude agents` calam? A própria em `waiting` (permissão), sempre; outra do mesmo checkout em `busy`, até 2 h do último progresso.
 * O `busy` da própria não cala: com o turno encerrado ele é um shell em segundo plano, e o turno em curso quem diz é o mod (`ocupada`). Outra sem `cwd` não se sabe onde está: não cala.
 */
function sessoesCalam(sessoes, { raiz, sessao, minha, eventos, agoraMs }) {
  const vivas = sessoes.filter(viva);
  const propria = (s) => s.sessionId === sessao || s.pid === minha?.pid;
  if (vivas.some((s) => propria(s) && s.status === 'waiting')) return true;
  return vivas.some((s) => !propria(s) && s.status === 'busy' && s.cwd !== '' && noCheckoutDe(s.cwd, raiz)) && agoraMs - ultimoProgresso(eventos) < OUTRA_OCUPADA_MS;
}

// ─────────────────────────────────────────────────────────────── fatos do disco

/** Gate com a marca de recurso serial VIVA para este projeto: lida, nunca criada nem retirada. Marca de gate morto ou ilegível não conta. */
function testeEmCurso(raiz) {
  try {
    const { projeto } = projetoDe(raiz);
    const dir = join(dirDeEstado(process.env), 'sujo');
    return readdirSync(dir).some((nome) => {
      const m = /^[0-9a-f]{12}\.(.+)\.json$/.exec(nome);
      if (m === null) return false;
      const l = lerMarca(dir, projeto, m[1]); // recurso que só outro projeto marcou: aqui a marca é ausente
      return l.estado === 'ok' && donoDaMarca(l.marca, { pid: -1 }) === 'vivo';
    });
  } catch { return false; }
}

/** As fichas da pasta, de toda entrega. O nome já diz a chave; ficha que não se lê vale pela hora do arquivo, nunca como ausente. */
function lerFichas(pasta) {
  return readdirSync(pasta).flatMap((nome) => {
    const m = FICHA_RE.exec(nome);
    if (m === null) return [];
    const arquivo = join(pasta, nome);
    let em = Number.NaN;
    try { em = Date.parse(JSON.parse(readFileSync(arquivo, 'utf8')).em); } catch { /* vale a hora do arquivo */ }
    return [{ arquivo, entrega: m[1], classe: m[2], versao: Number(m[3]), n: Number(m[4]), em: Number.isFinite(em) ? em : statSync(arquivo).mtimeMs }];
  });
}

function lerPlano(dir) {
  try {
    const v = validarPlano(JSON.parse(readFileSync(join(dir, 'plano.json'), 'utf8')));
    return v.ok ? v.plano : null;
  } catch { return null; }
}

/** Uma volta inteira. Lança se a ficha não se cria: sem ficha não há memória, e o turno se repetiria a cada minuto. `inicioMs`: de quando conta o prazo das perguntas de git (o script passa a partida do processo). */
export async function volta(raiz, { agentes, propria, ocupada, fim } = {}, inicioMs = Date.now()) {
  const cala = { ok: true, ativo: true, fala: false, abrir: false, avisar: false, linhas: [] };
  if (raiz === null || !temOnboarding(raiz)) return { ...cala, ativo: false };
  const agoraMs = Date.now();
  const sessao = typeof propria === 'string' && SESSAO_RE.test(propria) ? propria : null;

  // o que o Stop e o painel já dizem, ou o que não é desta sessão (branch sem entrega cai na pasta `_sem-id`, que não tem plano)
  const branch = branchAtual(raiz);
  const entrega = idDaBranch(branch, idPadraoDe(raiz));
  if (entregaPublicada(raiz, entrega, sessao) || !podeTrabalhar(process.env)) return cala;
  // GM-37 T13 (REQ-PAR-1): o diário é o da raiz principal e o plano o do checkout da entrega (a mesma leitura do Stop); sem entrega na branch, a pasta `_sem-id` da sessão, que não tem plano
  const onde = entrega === null ? { dirDiario: dirEntrega(raiz, null), dirPlano: dirEntrega(raiz, null), principal: raiz, aviso: null, ilegivel: false } : await ondeLerAEntrega(raiz, entrega, branch, inicioMs);
  if (onde.ilegivel) throw new Error(`o checkout da entrega ${limpo(entrega)} não se leu${onde.aviso === null ? '' : `: ${limpo(onde.aviso)}`}`);
  const dir = onde.dirDiario;
  const plano = lerPlano(onde.dirPlano);
  const lido = lerEstrito(dir);
  const ord = lido.ok ? ordenar(lido.eventos) : lido;
  // 2 ou mais checkouts da entrega e a raiz sem plano (ou o git sem dizer onde ele está): nenhum plano se lê e o relógio avisa, como o Stop, em vez de calar
  const ambiguo = plano === null && onde.ambiguo === true;
  if ((plano === null && !ambiguo) || !ord.ok) return cala;
  const { eventos } = ord;

  const tabela = tabelaDeProcessos();
  const minha = processoDaSessao(process.env, tabela);
  if (!ambiguo && !quemFala(eventos, sessao, minha, tabela)) return cala;
  const fala = { ...cala, fala: true };

  let dizer;
  if (ambiguo) dizer = oQueDizerDoPlano({ entrega, eventos, aviso: onde.aviso, ocupada: ocupada === true, pausa: estadoDaPausa(raiz, raiz).autor });
  else {
    const { acao, calada } = await situacaoDoStop({ raiz, entrega, dir, plano, sessaoAtual: sessao, raizDasOutras: onde.principal });
    dizer = oQueDizer({
      entrega, eventos, agoraMs, acao, calada, ocupada: ocupada === true, vivos: vivosDe(agentes), teste: testeEmCurso(raiz), pausa: estadoDaPausa(raiz, raiz).autor, outroConta: onde.outroConta,
    });
  }
  gravarBatida(raiz, entrega, agoraMs);
  if (dizer === null) return fala;
  const pasta = pastaDoRelogio(raiz);
  const fichas = lerFichas(pasta);
  const ficha = fichaDevida(dizer, fichas.filter((x) => x.entrega === entrega), fim, agoraMs);
  if (ficha === null) return fala;

  // só a volta que abriria consulta as sessões; a conta que não se lê vem sem sessões e não cala
  const { sessoes } = await lerConta({ rodar: rodarProcesso, conta: 'propria', cwd: raiz, env: semVaga(process.env) });
  if (sessoesCalam(sessoes, { raiz, sessao, minha, eventos, agoraMs })) return fala;

  const criou = criarExclusivo(join(pasta, `${entrega}.${ficha.classe}.${ficha.versao}.${ficha.n}.json`), { em: new Date(agoraMs).toISOString() });
  if (!criou) return fala; // outra volta, ao mesmo tempo, abriu este turno
  for (const x of fichas) if (agoraMs - x.em > FICHA_VELHA_MS) try { unlinkSync(x.arquivo); } catch { /* outra volta já a tirou */ }
  // o aviso do plano (2 ou mais checkouts, plano escolhido por empate, outro plano que ainda conta) vai junto das linhas do turno que abre
  const doPlano = !ambiguo && typeof onde.aviso === 'string' && onde.aviso !== '' ? [String(onde.aviso).replace(/[\r\n\t]+/g, ' ').slice(0, 600)] : [];
  return { ...fala, abrir: true, avisar: ficha.n === FICHA_DO_AVISO, linhas: [...dizer.linhas, ...doPlano] };
}

export async function main(argv) {
  if (argv.length !== 1 || argv[0] !== 'volta') {
    process.stderr.write('uso: relogio.mjs volta  (stdin: {agentes, propria, ocupada, fim: {ms, falhou}})\n');
    return 2;
  }
  let saida;
  try {
    const { agentes, propria, ocupada, fim } = JSON.parse(readFileSync(0, 'utf8'));
    saida = await volta(raizPorFs(process.cwd()), { agentes, propria, ocupada, fim }, performance.timeOrigin);
  } catch (e) {
    saida = { ok: false, ativo: true, fala: false, abrir: false, avisar: false, linhas: [], erro: limpo(e?.message ?? e) };
  }
  process.stdout.write(`${JSON.stringify(saida)}\n`);
  return saida.ok ? 0 : 1;
}

if (ehEntrypoint(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
