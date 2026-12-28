#!/usr/bin/env node
/**
 * Painel (E4, GM-12, T9): CLI de LEITURA. Única borda de E/S do painel; o núcleo (`dist/painel*.js`) é puro.
 *
 *   painel.mjs estado [--agentes] [--pacote <nome>] [--entrega <ID>]
 *   painel.mjs texto  [--sombra] [--largura N] [--preset esquadrao|executivo] [--tema color|mono] [--pacote <nome>] [--agentes] [--entrega <ID>]
 *   painel.mjs medir  [--agentes]   (GM-14 REQ-DIA-1: o ÚNICO subcomando que grava; em `painel-medir.mjs`. GM-15 T4 (REQ-ENT-1 c), papel novo: além de
 *                                    `fato.medido` grava `entrega.encerrada` (origem automática) quando um PR com base `main` encerra a entrega)
 *
 * `--agentes`: JSON em stdin `{sessao:{percent,tokens,window,h5,d7,x,notificacao,pacote}, agentes:[{id,type,description,status,transcript}]|null}`
 * (sombra-p1d D-M3). SEM `--agentes` o stdin NUNCA é lido (a skill chama pelo Bash com stdin herdado: o CLI travaria).
 * `estado` imprime `{ok:true, estado, avisos}`; `texto` imprime `paraTexto(renderPainel(...))` (padrão: 80 colunas, esquadrao, mono).
 * Falha: UMA linha JSON `{ok:false, erro, mensagem}`, rc 1; uso errado rc 2. `texto` falha com a mesma linha JSON.
 *
 * GM-15 T32 (REQ-ENT-2 emenda 4): o estado ganha `projeto` (uma linha por PBI/entrega, lidas em TODAS as worktrees de `git worktree list`; `projeto.ts` é o núcleo
 * puro) e `temPlanoJson`; o `texto` desenha o projeto acima da entrega. Falha do `git worktree list` ⇒ só a árvore atual + aviso (stderr).
 *
 * `estado` e `texto` SÓ LEEM (D8). Nada de `decidirAgora`, lock, âncora, `append` ou `.harness/` criado: o painel pode rodar a cada 30 s, durante um deploy, com a janela fechada.
 * Única escrita: o cache das datas dos planos (`gabarito-painel-datas.json`, GM-35 T12), dentro do diretório do git, por troca de arquivo; sem ele o painel recalcula.
 * A decisão de entrega vem de `prepararLeitura` + `decisaoDe` (entrega.mjs), só com o loop em `concluir`.
 *
 * LEITURA ESTÁVEL DO DIÁRIO (D-M2). O diário são vários `events.<sessao>.jsonl` de processos diferentes; lidos em sequência, uma linha em gravação
 * ou um evento que cai num arquivo já lido (e o que depende dele num ainda não lido) parecem diário inválido. `lerDiarioEstavel` compara
 * (nome, tamanho) de todo `events.*.jsonl` antes e depois da leitura: iguais ⇒ vale; diferentes ⇒ relê, até 3 vezes (50 ms entre elas); 3 instáveis ⇒
 * `diario_em_escrita` (falha de leitura, NUNCA PAROU). "Inválido" só vale lido estável.
 *
 * LIMITES DECLARADOS. (1) `prepararLeitura` relê o diário (2ª fotografia); só alimenta `decisaoEntrega`. (2) `AgentePainel.tok` = soma com dedupe da
 * CAUDA lida (≤ 256 KB), não do transcript inteiro (MINOR, backlog: nenhum render o lê).
 */
import { execFileSync } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isatty } from 'node:tty';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ehEntrypoint } from '../lib/cli.mjs';
import { idPadraoDe, lerBaseDaEntrega, lerConfigHead, lerConfigOrigin } from '../lib/config.mjs';
import { dirEntrega, lerEstrito } from '../dist/diario.js';
import { lerConfigEntrega, politicaEfetiva, resolverBaseEntrega } from '../dist/entrega.js';
import { estadoDe, ordenar, proximaAcao, TIPOS_DE_TASK } from '../dist/loop.js';
import { decisoesDaSombra, entregueDe, etapasDasAnteriores, fechamentoDasAnteriores, projetarPainel, renderPainel, ritmoDasAnteriores, umaLinhaDe } from '../dist/painel.js';
import { handbacksDoDiario, validarPacote, validarStdinAgentes, usoDoTranscript } from '../dist/painel-equipe.js';
import { autorDaPausa, existePausar, lerPausa, raizesDePausa, raizPorFs } from '../dist/guarda.js';
import { sessaoAuxiliarEm } from '../dist/perguntas.js';
import { fusoValido } from '../dist/painel-hora.js';
import { paraTexto } from '../dist/painel-texto.js';
import { lerX } from '../dist/pouso.js';
import { textoBaseAlta } from '../dist/limite-contexto.js';
import { sessoesDeRetomada } from '../dist/pouso-pendente.js';
import { avisoDePlanoAberto, encerramentoDe, idDaBranch, planoAberto, prForaDaBaseDaEntrega, prSoPeloTitulo, trilhaDe } from '../dist/trilha.js';
import { proximaEntrega } from '../dist/depende.js';
import { branchesDe, cardDe, padraoLegadoValido, planoLegadoDe, planoMdDoCard, projetarProjeto, terminaisValidos, worktreesDe } from '../dist/projeto.js';
import { temOnboarding } from './cartao-sessao.mjs';
import { carregarPlano, checkoutDaSessao, configDoLote, contexto, contextoDaSessao, filaDaRaiz, lerDiarioEstrito, lerSpec, lerSpecs, leiturasOutras, medicaoDoPouso } from './loop.mjs';
import { decisaoDe, pausado, prepararLeitura } from './entrega.mjs';
import { medir } from './painel-medir.mjs';
import { situacoesDasDonas } from './loop-dono.mjs';
import { SINAL_FRESCO_MS } from './stop-loop.mjs';

/**
 * GM-15 T19 (REQ-POU-4): o leitor do sinal do loop é o do mod (`mod/gabarito.mjs`, T17: `arquivoSinalLoop` + `interpretarSinalLoop`, o mesmo que o Stop importa), sem cópia.
 * A cópia dos gates em `tools/` não leva o mod: sem ele o sinal é não conferível (`null`), nunca lança.
 */
const MOD_GABARITO = await import(new URL('../../mod/gabarito.mjs', import.meta.url).href).catch(() => null);

const AQUI = dirname(fileURLToPath(import.meta.url));
const MOD_NOMES = join(AQUI, '..', '..', 'mod', 'temas', 'nomes');
const PACOTE_PADRAO = 'terra-media';
const PACOTE_RE = /^[a-z0-9-]{1,32}$/;
const ENTREGA_RE = /^[A-Z]+-\d+$/;
const SESSAO_RE = /^[A-Za-z0-9._-]{1,128}$/;
const LARGURA_RE = /^[1-9]\d{0,5}$/;
const PRESETS = ['esquadrao', 'executivo'];
const TEMAS = ['color', 'mono'];
const CAUDA_MAX = 262144;
const STDIN_MAX = 4 * 1024 * 1024;
const TENTATIVAS = 3;
const INTERVALO_MS = 50;
const SINAIS_NEUTROS = { slots: 1, percent: null, x: 50, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: false };
const USO = 'uso: painel.mjs estado [--agentes] [--pacote <nome>] [--entrega <ID>] [--sessao <id>] | painel.mjs texto [--sombra] [--largura N] [--preset esquadrao|executivo] [--tema color|mono] [--pacote <nome>] [--agentes] [--entrega <ID>] [--sessao <id>] | painel.mjs medir [--agentes]';

/** Falha com código: vira `{ok:false, erro, mensagem}` (rc 1; uso é 2). */
class Falha extends Error {
  constructor(erro, mensagem, rc = 1) {
    super(mensagem);
    this.erro = erro;
    this.rc = rc;
  }
}

const ehObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const numero = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

// ─────────────────────────────────────────────────────────────── argumentos

/** Estrito: subcomando, flag desconhecida, repetida, sem valor, valor fora da forma e posicional a mais são uso (rc 2). */
export function lerArgs(argv) {
  const [cmd, ...resto] = argv;
  if (cmd !== 'estado' && cmd !== 'texto' && cmd !== 'medir') throw new Falha('uso', `subcomando ${JSON.stringify(cmd ?? null)}: esperado estado, texto ou medir. ${USO}`, 2);
  const COM_VALOR = cmd === 'texto' ? ['largura', 'preset', 'tema', 'pacote', 'entrega', 'sessao'] : cmd === 'medir' ? [] : ['pacote', 'entrega', 'sessao'];
  const flags = {};
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i];
    if (!a.startsWith('--')) throw new Falha('uso', `argumento inesperado ${JSON.stringify(a)}. ${USO}`, 2);
    const nome = a.slice(2);
    if (Object.hasOwn(flags, nome)) throw new Falha('uso', `${a} repetido. ${USO}`, 2);
    if (nome === 'agentes') {
      flags.agentes = true;
    } else if (nome === 'sombra' && cmd === 'texto') {
      flags.sombra = true; // GM-15 T36 (emenda 24 m.3): lista as decisões da Sombra desde a última resposta do dono
    } else if (COM_VALOR.includes(nome)) {
      const v = resto[i + 1];
      if (v === undefined || v.startsWith('--')) throw new Falha('uso', `${a} exige um valor. ${USO}`, 2);
      flags[nome] = v;
      i++;
    } else {
      throw new Falha('uso', `flag desconhecida${cmd === 'estado' && ['largura', 'preset', 'tema'].includes(nome) ? ` em estado (${a} é do texto)` : ''}: ${a}. ${USO}`, 2);
    }
  }
  if (flags.largura !== undefined && !LARGURA_RE.test(flags.largura)) throw new Falha('uso', `--largura ${JSON.stringify(flags.largura)}: esperado inteiro >= 1. ${USO}`, 2);
  if (flags.preset !== undefined && !PRESETS.includes(flags.preset)) throw new Falha('uso', `--preset ${JSON.stringify(flags.preset)}: esperado ${PRESETS.join(' | ')}. ${USO}`, 2);
  if (flags.tema !== undefined && !TEMAS.includes(flags.tema)) throw new Falha('uso', `--tema ${JSON.stringify(flags.tema)}: esperado ${TEMAS.join(' | ')}. ${USO}`, 2);
  if (flags.pacote !== undefined && !PACOTE_RE.test(flags.pacote)) throw new Falha('uso', `--pacote ${JSON.stringify(flags.pacote)} fora da forma ${PACOTE_RE}. ${USO}`, 2);
  if (flags.sessao !== undefined && !SESSAO_RE.test(flags.sessao)) throw new Falha('uso', `--sessao ${JSON.stringify(flags.sessao)} fora da forma ${SESSAO_RE}. ${USO}`, 2);
  if (flags.entrega !== undefined && !ENTREGA_RE.test(flags.entrega)) throw new Falha('uso', `--entrega ${JSON.stringify(flags.entrega)} fora da forma ${ENTREGA_RE}. ${USO}`, 2);
  return { cmd, flags };
}

// ─────────────────────────────────────────────────────────────── stdin (só com --agentes)

function lerStdin() {
  if (isatty(0)) return '';
  const partes = [];
  const buf = Buffer.alloc(65536);
  let total = 0;
  for (;;) {
    let n;
    try {
      n = readSync(0, buf, 0, buf.length, null);
    } catch (e) {
      if (e?.code === 'EAGAIN') { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); continue; }
      if (e?.code === 'EOF') break;
      throw new Falha('stdin_ausente', `stdin ilegível (${e?.code ?? e?.message})`);
    }
    if (n === 0) break;
    total += n;
    if (total > STDIN_MAX) throw new Falha('stdin_invalido', `stdin passa de ${STDIN_MAX} bytes`);
    partes.push(Buffer.from(buf.subarray(0, n)));
  }
  return Buffer.concat(partes).toString('utf8');
}

/** Texto do stdin ⇒ objeto. Vazio ⇒ `stdin_ausente`; não JSON e JSON não objeto ⇒ `stdin_invalido` (mensagens distintas). */
export function lerEntradaAgentes(texto) {
  if (typeof texto !== 'string' || texto.trim() === '') throw new Falha('stdin_ausente', '--agentes sem JSON no stdin');
  let bruto;
  try { bruto = JSON.parse(texto); } catch (e) { throw new Falha('stdin_invalido', `stdin não é JSON (${String(e.message).split('\n')[0]})`); }
  if (!ehObj(bruto)) throw new Falha('stdin_invalido', 'stdin é JSON mas não é um objeto {sessao, agentes}');
  return bruto;
}

// ─────────────────────────────────────────────────────────────── transcript (cauda)

/**
 * Últimas `max` bytes do arquivo como linhas. Corte no meio de uma linha ⇒ descarta a 1ª (partida); corte exatamente depois de `\n` ⇒ MANTÉM.
 * Ausente, não abre ou erro de leitura ⇒ `null`; arquivo vazio ⇒ `[]`. Abre sem seguir link e sem bloquear (FIFO).
 */
export function lerCauda(caminho, max = CAUDA_MAX) {
  let fd;
  try {
    fd = openSync(caminho, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    const st = fstatSync(fd);
    if (!st.isFile()) return null;
    const size = st.size;
    if (size === 0) return [];
    const inicio = Math.max(0, size - max);
    // 1 byte a mais, antes da janela, para saber se o corte caiu no começo de uma linha
    const de = inicio > 0 ? inicio - 1 : 0;
    const buf = Buffer.alloc(size - de);
    let lido = 0;
    while (lido < buf.length) {
      const n = readSync(fd, buf, lido, buf.length - lido, de + lido);
      if (n === 0) break;
      lido += n;
    }
    let corpo = buf.subarray(0, lido);
    if (inicio > 0) {
      const partida = corpo[0] !== 0x0a;
      corpo = corpo.subarray(1);
      if (partida) {
        const i = corpo.indexOf(0x0a);
        corpo = i < 0 ? Buffer.alloc(0) : corpo.subarray(i + 1);
      }
    }
    return corpo.toString('utf8').split('\n').filter((l) => l !== '');
  } catch {
    return null;
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* já fechado */ } }
  }
}

/** O transcript do item só vale na forma `<abs>/subagents/agent-<id>.jsonl`, sem `..`, arquivo regular (nem link, nem FIFO). Senão `null`, sem abrir. */
function caminhoDoTranscript(item) {
  const t = item.transcript;
  if (typeof t !== 'string' || t === '' || t.includes('\0') || !isAbsolute(t)) return null;
  if (t.split(/[\\/]/).includes('..')) return null;
  if (basename(t) !== `agent-${item.id}.jsonl`) return null;
  if (basename(dirname(t)) !== 'subagents') return null;
  try {
    return lstatSync(t).isFile() ? t : null;
  } catch {
    return null;
  }
}

/** GM-20 REQ-FAN-2: o `mtime` (ms) do transcript JÁ validado por `caminhoDoTranscript` (mesma lstat); sem transcript legível ⇒ `null` e a regra de silêncio não vale. */
function atividadeDoItem(item) {
  const caminho = caminhoDoTranscript(item);
  if (caminho === null) return null;
  try {
    const ms = lstatSync(caminho).mtimeMs;
    return Number.isFinite(ms) ? ms : null;
  } catch {
    return null;
  }
}

function usoDoItem(item) {
  const caminho = caminhoDoTranscript(item);
  if (caminho === null) return null;
  const linhas = lerCauda(caminho);
  return linhas === null ? null : usoDoTranscript(linhas);
}

// ─────────────────────────────────────────────────────────────── diário estável (D-M2)

function fotoDoDiario(dir) {
  let nomes;
  try {
    nomes = readdirSync(dir);
  } catch {
    return '';
  }
  return nomes
    .filter((n) => /^events\..+\.jsonl$/.test(n))
    .sort()
    .map((n) => {
      try { return `${n}:${lstatSync(join(dir, n)).size}`; } catch { return `${n}:?`; }
    })
    .join('|');
}

const dormirSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * `{eventos, motivo?}`: `eventos` é a lista, `[]` (nenhum arquivo) ou `null` (inválido LIDO ESTÁVEL; `motivo` diz por quê).
 * Instável nas 3 tentativas ⇒ `Falha('diario_em_escrita')`. `deps` troca o leitor, a foto, o sono e os números (testes).
 */
export function lerDiarioEstavel(dir, deps = {}) {
  const { ler = lerDiarioEstrito, foto = fotoDoDiario, dormir = dormirSync, tentativas = TENTATIVAS, intervaloMs = INTERVALO_MS } = deps;
  for (let i = 0; i < tentativas; i++) {
    const antes = foto(dir);
    let r;
    try {
      r = { eventos: ler(dir) };
    } catch (e) {
      if (typeof e?.erro !== 'string') throw e;
      r = { eventos: null, motivo: e.message };
    }
    if (foto(dir) === antes) return r;
    if (i < tentativas - 1) dormir(intervaloMs);
  }
  throw new Falha('diario_em_escrita', `o diário mudou durante a leitura ${tentativas} vezes seguidas (escrita em curso): tente de novo`);
}

// ─────────────────────────────────────────────────────────────── visão de projeto (GM-15 T32, REQ-ENT-2 emenda 4)

const TEXTO_MAX = 1024 * 1024;

/** Texto de arquivo regular (≤ 1 MiB, nunca link); qualquer falha ⇒ `null`. */
function lerTextoSeguro(caminho) {
  try {
    const st = lstatSync(caminho);
    return st.isFile() && st.size <= TEXTO_MAX ? readFileSync(caminho, 'utf8') : null;
  } catch {
    return null;
  }
}

/** Caminho relativo de config/card (`docs/fluxo/pbis/`): sem barra inicial, sem `..`, sem vazio; devolve sem barra final, ou `null`. */
function relativoSeguro(c) {
  if (typeof c !== 'string' || c === '' || c.length > 300 || isAbsolute(c) || c.includes('\0')) return null;
  const limpo = c.replace(/\/+$/, '');
  return limpo === '' || limpo.split('/').includes('..') ? null : limpo;
}

/** `git worktree list --porcelain` na árvore atual; falha ⇒ `{ok:false, motivo}` (o aviso é de `worktreesDe`). */
function worktreeListDoGit(atual) {
  try {
    return { ok: true, saida: execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: atual, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000 }) };
  } catch (e) {
    return { ok: false, motivo: String(e?.stderr || e?.message || 'erro desconhecido').trim().split('\n')[0].slice(0, 120) };
  }
}

/**
 * Data (ms) do último commit que tocou `rel` na árvore `caminho`; sem git, não versionado ou saída estranha ⇒ `null` (emenda 19: empate/sem data ⇒ árvore atual).
 * O prazo do processo é o que resta do `orcamento` das datas da leitura (GM-35 T12): sem nada, não abre o git e marca `estourou`; o git que passa do prazo também.
 */
function commitMsDe(caminho, rel, git, orcamento) {
  const resta = orcamento.restante();
  if (resta <= 0) { orcamento.estourou = true; return null; }
  try {
    const s = git(caminho, ['log', '-1', '--format=%ct', '--', rel], resta).trim();
    return /^\d{1,12}$/.test(s) ? Number(s) * 1000 : null;
  } catch (e) {
    if (ehPrazoEsgotado(e)) orcamento.estourou = true;
    return null;
  }
}

// ───────────────────────────────────────────────────────── datas dos planos por HEAD (GM-35 T12, REQ-PNL-1, #105)

const PLANO_GIT_RE = /^\.harness\/entregas\/([^/]+)\/plano\.json$/;
const ID_SEGURO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const NOME_CACHE_DATAS = 'gabarito-painel-datas.json';
const CACHE_DATAS_VERSAO = 2; // 2: por HEAD só os planos já calculados, com o "sem commit" (`null`) explícito; a forma 1 (todo plano do HEAD) vira vazio, sem erro
const CACHE_DATAS_MAX = 1000000; // bytes; abaixo do 1 MiB que `lerTextoSeguro` aceita, para o arquivo gravado nunca ser recusado na leitura

// Orçamento das datas, por leitura: a soma de todos os processos do git das datas (1 log por HEAD novo e o git por plano). O mod mata `painel.mjs estado` aos 5 s
// (mod/painel.mjs:38); 2,5 s deixam folga para o resto da leitura (árvores, núcleo, saída). Passou: vale o que já foi lido, o resto fica sem data e sai 1 aviso.
const ORCAMENTO_DATAS_MS = 2500;

/** `git` das datas: a leitura de todo o histórico de um HEAD; falha, prazo (`timeoutMs`, o que resta do orçamento) ou saída acima do teto lançam. */
function gitDasDatas(cwd, args, timeoutMs) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: Math.max(1, Math.floor(timeoutMs)), maxBuffer: 256 * 1024 * 1024 });
}

/** O prazo das datas acabou: o git (ou o de mentira do teste) parou por prazo, `execFileSync` lança com `code` `ETIMEDOUT`, ou a leitura/caminhada conferiu o relógio e o orçamento tinha acabado. */
const ehPrazoEsgotado = (e) => e?.code === 'ETIMEDOUT';

class PrazoEsgotado extends Error {
  constructor() { super('orçamento das datas esgotado'); this.code = 'ETIMEDOUT'; }
}

/**
 * Orçamento de `totalMs` a contar de agora, pelo `relogio` (ms); `restante()` pode ser negativo. `estourou` fica verdadeiro quando um HEAD ou plano ficou sem ler;
 * `avancou`, quando alguma data nova ficou guardada em disco (a volta seguinte continua dali).
 */
function orcamentoDeDatas(relogio, totalMs) {
  const inicio = relogio();
  return { estourou: false, avancou: false, restante: () => totalMs - (relogio() - inicio) };
}

/**
 * O log de um HEAD, lido de UM `git log --full-history --sparse --diff-merges=first-parent --raw` (todo commit, com os pais de verdade e o que mudou contra o
 * 1º pai): `nos` (sha ⇒ `{ ct, pais, mud }`, `mud` = id ⇒ estado do arquivo naquele commit, só nos commits que o mudam), `ids` (todo plano que o histórico já teve)
 * e `topo`. Só LÊ a saída (a cada 4096 linhas confere `expirou`, o orçamento da leitura); a data de cada plano sai depois, por `dataDoPlano`, só do plano pedido.
 * Saída fora da forma (cabeçalho, pai ou linha estranha, HEAD que não veio) lança: data nunca é inventada.
 */
function logDe(saida, head, expirou) {
  const nos = new Map();
  const ids = new Set();
  let no = null;
  let lidas = 0;
  for (const l of saida.split('\n')) {
    if ((++lidas & 4095) === 0 && expirou()) throw new PrazoEsgotado();
    if (l.startsWith('@')) {
      const [sha, ct, ...pais] = l.slice(1).split(' ');
      if (!SHA_RE.test(sha) || !/^\d{1,12}$/.test(ct) || pais.some((p) => p !== '' && !SHA_RE.test(p))) throw new Error('cabeçalho do log fora da forma');
      no = { ct: Number(ct), pais: pais.filter((p) => p !== ''), mud: null };
      nos.set(sha, no);
    } else if (l.startsWith(':')) {
      const t = l.indexOf('\t');
      const campos = l.slice(1, t).split(' ');
      if (no === null || t < 0 || campos.length !== 5) throw new Error('linha do log fora da forma');
      const m = PLANO_GIT_RE.exec(l.slice(t + 1));
      if (m === null) continue; // nome que o git cita entre aspas, ou outro arquivo: não é plano
      ids.add(m[1]);
      (no.mud ??= new Map()).set(m[1], /^0+$/.test(campos[3]) ? null : `${campos[1]} ${campos[3]}`);
    }
  }
  if (!nos.has(head)) throw new Error('HEAD fora do log');
  return { topo: head, nos, ids };
}

/**
 * Data (segundos) do plano `id` que `git log -1 --format=%ct <HEAD> -- <plano>` daria, ou `null` (sem commit), caminhando o `log` só por esse plano. Com um
 * caminho só, o git parte do HEAD e, em cada commit, segue o 1º pai em que o arquivo é IGUAL (modo e blob), sem olhar o outro lado do merge; o commit que mostra
 * é o primeiro que não é igual a nenhum pai (na raiz: o que tem o arquivo). O estado do arquivo em cada commit sai da cadeia do 1º pai; a caminhada é a mesma do
 * git. A cada 256 passos confere `expirou` (o orçamento da leitura) e, esgotado, lança `PrazoEsgotado`: nada guardado, nada inventado. `aoCaminhar(id)` (testes)
 * conta as caminhadas. Plano que o histórico nunca teve não caminha. Pai que o log não trouxe lança.
 */
export function dataDoPlano(log, id, expirou = () => false, aoCaminhar = () => {}) {
  const { topo, nos, ids } = log;
  if (!ids.has(id)) return null;
  aoCaminhar(id);
  const memo = new Map();
  let passos = 0;
  const estado = (inicio) => { // estado do arquivo no commit: o do 1º pai até um commit que o muda; raiz sem o arquivo ⇒ ausente
    const trilha = [];
    let c = inicio;
    let s;
    for (;;) {
      if ((passos++ & 255) === 0 && expirou()) throw new PrazoEsgotado();
      if (memo.has(c)) { s = memo.get(c); break; }
      const n = nos.get(c);
      if (n === undefined) throw new Error('pai fora do log');
      if (n.mud?.has(id)) { s = n.mud.get(id); break; }
      if (n.pais.length === 0) { s = null; break; }
      trilha.push(c);
      c = n.pais[0];
    }
    for (const t of [...trilha, c]) memo.set(t, s);
    return s;
  };
  let c = topo;
  for (;;) {
    const n = nos.get(c);
    const s = estado(c);
    if (n.pais.length === 0) return s === null ? null : n.ct;
    const igual = n.pais.find((p) => estado(p) === s);
    if (igual === undefined) return n.ct;
    c = igual;
  }
}

/**
 * O log de `head` por UM processo do git, com o prazo `timeoutMs` (o que resta do orçamento) e a leitura da saída conferindo `expirou`. Lança se o git falha ou o prazo acaba.
 * Cada flag tem a config contrária do repositório num teste (datas-config-do-repo): `log.showRoot` (a raiz sem linhas), `diff.renames` (par de caminhos numa
 * linha só), `log.diffMerges` (merge sem linhas, repetido ou combinado) e `log.showSignature` (chama o gpg). `core.quotepath` e `core.abbrev` não pedem flag:
 * id fora de `ID_SEGURO_RE` nunca é consultado (cita-se ou não, o painel não o usa) e a abreviação do git é única por objeto, então 2 blobs nunca dão o mesmo texto.
 * Sem `--full-history`, por equivalência medida (git 2.54; sonda no relatório): `--diff-merges=first-parent` já desliga a poda de merge; o git sem essa flag poda o 1º pai de
 * um merge igual ao 2º em TODOS os planos (e o plano que só mudou ali ganha a data errada), e com ela a saída é idêntica à do `--full-history`. O teste
 * `datas-iguais-ao-git-log-1 (full-history)` fica para derrubar um git que podasse mesmo assim.
 */
export function lerLogDoHead(git, cwd, head, timeoutMs = 10000, expirou = () => false) {
  if (!SHA_RE.test(head)) throw new Error('HEAD fora da forma');
  return logDe(git(cwd, ['-c', 'log.showRoot=true', 'log', head, '--sparse', '--diff-merges=first-parent', '--raw', '--no-renames',
    '--no-show-signature', '--format=@%H %ct %P', '--', ':(glob).harness/entregas/*/plano.json'], timeoutMs), head, expirou);
}

/** `HEAD <sha>` de cada bloco do `git worktree list --porcelain`, por caminho; HEAD sem commit (zeros) ou fora da forma fica de fora. */
function headsDe(saida) {
  const m = new Map();
  for (const bloco of String(saida).split(/\n\s*\n/)) {
    const linhas = bloco.split('\n').map((l) => l.trim());
    const wt = linhas.find((l) => l.startsWith('worktree '));
    const h = linhas.find((l) => l.startsWith('HEAD '));
    if (wt !== undefined && h !== undefined && SHA_RE.test(h.slice(5)) && !/^0+$/.test(h.slice(5))) m.set(wt.slice('worktree '.length), h.slice(5));
  }
  return m;
}

/**
 * Onde guardar as datas: dentro do diretório do git da worktree principal (a 1ª da lista; no repositório bare, ele mesmo), que o git nunca versiona e todas as
 * worktrees dividem. Sem a linha `worktree` ⇒ `null` (recalcula). Se esse diretório não aceita escrita (ou `.git` é um arquivo), a gravação falha em silêncio.
 */
function cacheDeDatas(saidaDaLista) {
  const linhas = (String(saidaDaLista).split(/\n\s*\n/)[0] ?? '').split('\n').map((l) => l.trim());
  const wt = linhas.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
  if (wt === undefined) return null;
  return linhas.includes('bare') ? join(wt, NOME_CACHE_DATAS) : join(wt, '.git', NOME_CACHE_DATAS);
}

/** Data guardada de um plano num HEAD: segundos, ou `null` = o histórico do HEAD nunca teve commit do plano (guardado para não reler o log por causa dele). */
const dataValida = (ct) => ct === null || (Number.isSafeInteger(ct) && ct >= 0 && ct <= 999999999999);

/** Lê o cache de datas (HEAD ⇒ plano ⇒ data) validando a forma inteira; qualquer desvio (ausente, grande, JSON ruim, versão, sha, id, data) derruba o arquivo todo ⇒ vazio. Só datas e shas entram. */
function lerCacheDeDatas(caminho) {
  const vazio = new Map();
  if (caminho === null) return vazio;
  const texto = lerTextoSeguro(caminho);
  if (texto === null) return vazio;
  let obj;
  try { obj = JSON.parse(texto); } catch { return vazio; }
  if (!ehObj(obj) || obj.v !== CACHE_DATAS_VERSAO || !ehObj(obj.heads)) return vazio;
  const heads = new Map();
  for (const [sha, porId] of Object.entries(obj.heads)) {
    if (!SHA_RE.test(sha) || !ehObj(porId)) return vazio;
    const datas = new Map();
    for (const [id, ct] of Object.entries(porId)) {
      if (!ID_SEGURO_RE.test(id) || !dataValida(ct)) return vazio;
      datas.set(id, ct);
    }
    heads.set(sha, datas);
  }
  return heads;
}

const textoDoCache = (heads) => JSON.stringify({ v: CACHE_DATAS_VERSAO, heads: Object.fromEntries([...heads].map(([sha, datas]) => [sha, Object.fromEntries(datas)])) });

/**
 * Funde o que está em `memoria` com o que o arquivo tem AGORA (outra leitura pode ter gravado datas entre a nossa leitura e esta gravação, plano por plano), fica só com
 * os HEADs que alguma worktree usa (`usados`: o que saiu não volta, o que está em uso não se perde) e grava por troca de arquivo (escreve num vizinho e renomeia: quem
 * lê vê o arquivo antigo ou o novo, nunca um pedaço). Nada a mudar, sem permissão, disco cheio ou acima do teto ⇒ não grava, sem erro. Devolve `mapa` (o fundido) e
 * `guardado` (o arquivo, depois da chamada, tem tudo o que `memoria` tem dos HEADs em uso: a volta seguinte parte dali).
 */
function gravarCacheDeDatas(caminho, memoria, usados, max) {
  if (caminho === null) return { mapa: memoria, guardado: false };
  const disco = lerCacheDeDatas(caminho);
  const fundido = new Map();
  for (const origem of [disco, memoria]) for (const [sha, porId] of origem) if (usados.has(sha)) fundido.set(sha, new Map([...(fundido.get(sha) ?? []), ...porId]));
  const texto = textoDoCache(fundido);
  if (texto === textoDoCache(disco)) return { mapa: fundido, guardado: true };
  if (Buffer.byteLength(texto) > max) return { mapa: fundido, guardado: false };
  const tmp = `${caminho}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmp, texto, { flag: 'wx' });
    renameSync(tmp, caminho);
    return { mapa: fundido, guardado: true };
  } catch {
    try { unlinkSync(tmp); } catch { /* o vizinho nem chegou a nascer */ }
    return { mapa: fundido, guardado: false };
  }
}

/**
 * As datas dos planos de cada HEAD, calculadas SÓ para o plano pedido e guardadas por sha e id (`de(head, cwd, id)`): plano já guardado no HEAD (com o "sem commit" `null`
 * explícito) não abre processo nem caminha; plano que falta num HEAD guardado relê o log SÓ desse HEAD (1 vez por leitura, `logs`) e caminha só por ele; cada data nova é
 * gravada NA HORA (se a leitura for morta no meio, o que já foi calculado fica). O orçamento (`orcamento`) cobre o git (o prazo é o que resta), a leitura da saída e a
 * caminhada (elas conferem o relógio): sem nada, o plano fica sem data (`de` devolve `undefined`) e `orcamento.estourou` sobe; o que acabou no meio não é guardado.
 * Outra falha (git, saída fora da forma) ⇒ `undefined` para o HEAD inteiro, sem gravar, e `falhou` fica verdadeiro. O cache só mantém HEAD que alguma worktree
 * usa agora (`usados`). `aoCaminhar(head, id)` (testes) conta as caminhadas.
 */
function datasPorHead({ git, cachePath, usados, max, orcamento, aoCaminhar }) {
  let cache = null;
  const logs = new Map(); // HEAD ⇒ log desta leitura, ou `null` (git falhou, saída ruim ou prazo acabou: não se tenta de novo)
  const expirou = () => orcamento.restante() <= 0;
  const api = {
    falhou: false,
    de(head, cwd, id) {
      cache ??= lerCacheDeDatas(cachePath);
      const guardadas = cache.get(head);
      if (guardadas?.has(id)) return guardadas.get(id);
      if (!logs.has(head)) {
        let log = null;
        const resta = orcamento.restante();
        if (resta <= 0) {
          orcamento.estourou = true;
        } else {
          try {
            log = lerLogDoHead(git, cwd, head, resta, expirou);
          } catch (e) {
            if (ehPrazoEsgotado(e)) orcamento.estourou = true; else api.falhou = true;
          }
        }
        logs.set(head, log);
      }
      const log = logs.get(head);
      if (log === null) return undefined;
      let ct;
      try {
        ct = dataDoPlano(log, id, expirou, (i) => aoCaminhar?.(head, i));
      } catch (e) {
        if (ehPrazoEsgotado(e)) orcamento.estourou = true; else { api.falhou = true; logs.set(head, null); }
        return undefined;
      }
      cache.set(head, new Map([...(guardadas ?? []), [id, ct]]));
      const gravado = gravarCacheDeDatas(cachePath, cache, usados, max);
      cache = gravado.mapa;
      if (gravado.guardado) orcamento.avancou = true;
      return ct;
    },
    gravar() {
      if (cache === null) return;
      cache = gravarCacheDeDatas(cachePath, cache, usados, max).mapa;
    },
  };
  return api;
}

/** GM-20 REQ-LEG-1/3: plano antigo do card sem ponteiro, por `fluxo.planosLegados` (padrões já válidos); 2 arquivos ou mais para o mesmo PBI ⇒ não liga e avisa. */
function legadoDoCard(caminho, textoCard, idRe, legados, avisos) {
  const card = cardDe('', textoCard, idRe);
  if (card === null || existsFile(join(caminho, '.harness', 'entregas', card.id, 'plano.json'))) return null; // plano.json da entrega vale: o padrão nem é avaliado
  const achados = [];
  for (const { padrao, dir, nomes } of legados) for (const n of planoLegadoDe(nomes(caminho), padrao, card.id) ?? []) achados.push(dir === '' ? n : `${dir}/${n}`);
  const unicos = [...new Set(achados)];
  if (unicos.length > 1) { const a = `${card.id}: plano antigo ambíguo (${unicos.length} arquivos)`; if (!avisos.includes(a)) avisos.push(a); return null; }
  if (unicos.length === 0) return null;
  const texto = lerTextoSeguro(join(caminho, unicos[0]));
  return texto === null ? null : { caminho: unicos[0], texto };
}

/** O que a borda lê de UMA árvore, no formato de `ArvoreLida` (projeto.ts): cards de `fluxo.mapeamento.FL1`, o plano .md do card, `plano.json` e o diário de cada entrega. */
function lerArvoreDoProjeto(caminho, fl1, idRe, legados = [], avisos = []) {
  const cards = [];
  if (fl1 !== null) {
    let nomes = [];
    try { nomes = readdirSync(join(caminho, fl1)).filter((n) => n.endsWith('.md')).sort(); } catch { /* sem a pasta nesta árvore */ }
    for (const arquivo of nomes) {
      const texto = lerTextoSeguro(join(caminho, fl1, arquivo));
      if (texto === null) continue;
      const md = relativoSeguro(planoMdDoCard(texto));
      cards.push({ arquivo, texto, planoMd: md === null ? null : lerTextoSeguro(join(caminho, md)), planoLegado: md === null ? legadoDoCard(caminho, texto, idRe, legados, avisos) : null });
    }
  }
  const entregas = [];
  const base = join(caminho, '.harness', 'entregas');
  let ids = [];
  try { ids = readdirSync(base).filter((n) => idRe.test(n)).sort(); } catch { /* árvore sem entregas */ }
  for (const id of ids) {
    const dir = join(base, id);
    try { if (!lstatSync(dir).isDirectory()) continue; } catch { continue; }
    let plano = null;
    let texto = null;
    if (existsFile(join(dir, 'plano.json'))) {
      texto = lerTextoSeguro(join(dir, 'plano.json'));
      if (texto === null) plano = { ok: false, motivo: 'plano.json ilegível' };
      else {
        try { plano = { ok: true, bruto: JSON.parse(texto) }; } catch (e) { plano = { ok: false, motivo: `plano.json ilegível: ${String(e?.message ?? e).slice(0, 100)}` }; }
      }
    }
    const lido = lerEstrito(dir);
    entregas.push({ id, plano, planoTexto: texto, planoCommitMs: null, eventos: lido.ok ? lido.eventos : null });
  }
  return { caminho, cards, entregas };
}

/**
 * Põe `planoCommitMs` só nas entregas cujo `plano.json` DIFERE entre as árvores (ou está ilegível em alguma): com a mesma versão em todas, a escolha de
 * `escolherPlanoJson` dá o mesmo plano com ou sem data. `commitMs(caminho, rel)` vem de `projetoDoRepo`: por padrão, as datas de todos os planos de um HEAD saem de UM
 * processo do git e ficam guardadas por sha (`datasPorHead`); antes eram entregas × worktrees processos por leitura (102 de 111 chamadas, 2026-12-20; 709 e 28,4 s no
 * piloto, 2026-12-26). Tira o `planoTexto`, que não vai ao núcleo.
 */
function datarPlanosDivergentes(arvores, commitMs) {
  const porId = new Map();
  for (const a of arvores) {
    for (const e of a.entregas) {
      if (e.plano !== null) porId.set(e.id, [...(porId.get(e.id) ?? []), { caminho: a.caminho, e }]);
    }
  }
  const divergentes = new Set();
  for (const [id, lista] of porId) {
    if (lista.length < 2 || lista.every(({ e }) => e.planoTexto !== null && e.planoTexto === lista[0].e.planoTexto)) continue;
    divergentes.add(id);
  }
  // árvore por árvore, não plano por plano: as datas de um HEAD saem juntas, depois que o log dele foi lido; sem o orçamento da leitura, ficam HEADs inteiros por ler, não um pedaço de cada
  for (const a of arvores) {
    for (const e of a.entregas) {
      if (e.plano !== null && divergentes.has(e.id)) e.planoCommitMs = commitMs(a.caminho, join('.harness', 'entregas', e.id, 'plano.json'));
    }
  }
  for (const a of arvores) for (const e of a.entregas) delete e.planoTexto;
}

const existsFile = (c) => { try { return lstatSync(c).isFile(); } catch { return false; } };

const ID_EPIC = /^[A-Za-z][A-Za-z0-9_-]*$/;

/**
 * Títulos dos Epics (REQ-PRJ-3 b): o 1º `# ` de cada card de `fluxo.mapeamento.FL2`, por `id`. GM-23 REQ-PNL-5: lê a varredura de TODAS as worktrees (`arvores` = `{caminho, branch, externa}`,
 * a atual primeiro); a árvore atual vence, e o Epic só achado em worktree de outra branch sai em `soEm` (id ⇒ branch). Ausente (chave sem valor ou pasta que não existe) ⇒ `{}` sem aviso (o
 * cabeçalho leva só o ID); ilegível (caminho inválido, pasta ou card que não abre) ⇒ aviso, nunca título inventado.
 */
function titulosDosEpics(arvores, fl2Bruto, avisos) {
  const vazio = { titulos: {}, soEm: {} };
  if (fl2Bruto === undefined || fl2Bruto === null) return vazio;
  const fl2 = relativoSeguro(fl2Bruto);
  if (fl2 === null) { avisos.push('fluxo.mapeamento.FL2 inválido: os Epics saem só com o ID'); return vazio; }
  const titulos = {};
  const soEm = {};
  arvores.forEach((arv, i) => {
    let nomes;
    try { nomes = readdirSync(join(arv.caminho, fl2)).filter((n) => n.endsWith('.md')).sort(); } catch (e) {
      if (i === 0 && e?.code !== 'ENOENT') avisos.push(`fluxo.mapeamento.FL2 ilegível (${e?.code ?? 'erro'}): os Epics saem só com o ID`);
      return;
    }
    for (const arquivo of nomes) {
      const texto = lerTextoSeguro(join(arv.caminho, fl2, arquivo));
      if (texto === null) { if (i === 0) avisos.push(`Epic ${arquivo} ilegível: sai só com o ID`); continue; }
      const c = cardDe(arquivo, texto, ID_EPIC, null);
      if (c === null || c.titulo === null || c.titulo === '' || titulos[c.id] !== undefined) continue;
      titulos[c.id] = c.titulo;
      if (i > 0 && arv.externa !== null) soEm[c.id] = arv.externa;
    }
  });
  return { titulos, soEm };
}

/**
 * Visão de projeto (REQ-ENT-2 emenda 4): lê TODAS as worktrees de `git worktree list` (a atual primeiro; falha do git ⇒ só a atual + aviso) e entrega a
 * `projetarProjeto` (núcleo puro, T31). Só LÊ (a única escrita é o cache de datas, dentro do diretório do git). Testes trocam: `deps.worktreeList(atual)` (a lista),
 * `deps.commitMs(caminho, rel)` (a data por plano, sem cache), `deps.git(cwd, args, prazoMs)` (o git das datas), `deps.cachePath` (arquivo do cache; `null` = sem cache), `deps.cacheMax` (teto em bytes), `deps.relogio` e `deps.orcamentoMs` (o orçamento das datas) e `deps.aoCaminhar(head, id)` (conta as caminhadas).
 */
export function projetoDoRepo({ atual, cfg, idPadrao, agoraMs, fuso, deps = {} }) {
  const fl1 = relativoSeguro(cfg?.fluxo?.mapeamento?.FL1);
  let idRe;
  try { idRe = new RegExp(idPadrao); } catch { idRe = /^[A-Z]+-\d+$/; }
  const real = (c) => { try { return realpathSync(c); } catch { return c; } };
  const lista = (deps.worktreeList ?? worktreeListDoGit)(atual);
  const wt = worktreesDe(lista, real(atual));
  const branches = lista.ok ? new Map([...branchesDe(lista.saida)].map(([c, b]) => [real(c), b])) : new Map();
  const headsDoGit = lista.ok ? new Map([...headsDe(lista.saida)].map(([c, h]) => [real(c), h])) : new Map();
  const caminhos = [...new Set(wt.caminhos.map(real))];
  const avisosLeg = [];
  const legados = [];
  const brutos = cfg?.fluxo?.planosLegados;
  if (brutos !== undefined) {
    for (const padrao of Array.isArray(brutos) ? brutos : [brutos]) {
      const v = padraoLegadoValido(padrao);
      if (v === null) { const a = `planosLegados: padrão inválido "${String(padrao).slice(0, 80)}"`; if (!avisosLeg.includes(a)) avisosLeg.push(a); continue; }
      const lidos = new Map();
      legados.push({ padrao, dir: v.dir, nomes: (c) => { if (!lidos.has(c)) { try { lidos.set(c, readdirSync(join(c, v.dir))); } catch { lidos.set(c, []); } } return lidos.get(c); } });
    }
  }
  const arvores = caminhos.map((c) => {
    const branch = branches.get(c) ?? null;
    return { ...lerArvoreDoProjeto(c, fl1, idRe, legados, avisosLeg), branch };
  });
  // `deps.commitMs` (testes) troca tudo; sem ele, as datas saem do git por HEAD, guardadas em disco (`datasPorHead`); HEAD ou id fora da forma segura ⇒ o git por plano
  let datas = null;
  let orcamento = null;
  let commitMs = deps.commitMs;
  if (commitMs === undefined) {
    const cachePath = 'cachePath' in deps ? deps.cachePath : lista.ok ? cacheDeDatas(lista.saida) : null;
    const git = deps.git ?? gitDasDatas;
    orcamento = orcamentoDeDatas(deps.relogio ?? (() => performance.now()), deps.orcamentoMs ?? ORCAMENTO_DATAS_MS);
    datas = datasPorHead({ git, cachePath, usados: new Set(headsDoGit.values()), max: deps.cacheMax ?? CACHE_DATAS_MAX, orcamento, aoCaminhar: deps.aoCaminhar });
    commitMs = (caminho, rel) => {
      const head = headsDoGit.get(caminho);
      const id = rel.split(sep)[2] ?? '';
      if (head === undefined || !ID_SEGURO_RE.test(id)) return commitMsDe(caminho, rel, git, orcamento);
      const ct = datas.de(head, caminho, id); // segundos; `null` = sem commit; `undefined` = sem data nesta leitura
      return typeof ct === 'number' ? ct * 1000 : null;
    };
  }
  datarPlanosDivergentes(arvores, commitMs);
  if (datas?.falhou) avisosLeg.push('datas dos planos: leitura do git falhou, vale a árvore atual');
  if (orcamento?.estourou) {
    avisosLeg.push(orcamento.avancou
      ? 'datas dos planos: tempo esgotado, parte dos planos ficou sem data e vale a árvore atual; a próxima leitura continua de onde parou'
      : 'datas dos planos: tempo esgotado sem guardar nenhuma data nova (um HEAD sozinho pode não caber no tempo, ou o cache não grava): parte dos planos segue sem data e vale a árvore atual');
  }
  datas?.gravar();
  const avisos = [...(wt.aviso === null ? [] : [wt.aviso]), ...avisosLeg];
  // GM-16 T4: o que a config diz chega ao núcleo (que nunca lê config, D-G27). Ausente cai no padrão; ilegível avisa e cai no padrão, nunca "ok".
  let statusFl1 = cfg?.fluxo?.status?.FL1;
  if (statusFl1 !== undefined && (typeof statusFl1 !== 'object' || statusFl1 === null || Array.isArray(statusFl1))) {
    avisos.push('fluxo.status.FL1 ilegível: vale o quadro padrão');
    statusFl1 = undefined;
  }
  // GM-20 DT5: `fluxo.status.terminais` (lista de textos) substitui o padrão; forma inválida avisa e cai no padrão, nunca "ok"
  let terminais = cfg?.fluxo?.status?.terminais;
  if (terminais !== undefined && terminaisValidos(terminais) === null) {
    avisos.push('fluxo.status.terminais inválido: valem Superado, Cancelado e Descartado');
    terminais = undefined;
  }
  const vinculo = cfg?.fluxo?.vinculoPbiEpic;
  const externaDe = (a, i) => (i > 0 && typeof a.branch === 'string' ? a.branch : null);
  const epics = vinculo?.tipo === 'frontmatter' ? titulosDosEpics(arvores.map((a, i) => ({ caminho: a.caminho, externa: externaDe(a, i) })), cfg?.fluxo?.mapeamento?.FL2, avisos) : { titulos: {}, soEm: {} };
  return projetarProjeto(arvores, { agoraMs, fuso, idPadrao: idRe, avisos, statusFl1, terminais, opcoesComoContagem: cfg?.painel?.projeto?.opcoesComoContagem === true, vinculo, titulosEpic: epics.titulos, epicSoEm: epics.soEm });
}

// ─────────────────────────────────────────────────────────────── pacote de nomes

function lerPacoteDe(arquivo) {
  let texto;
  try { texto = readFileSync(arquivo, 'utf8'); } catch (e) { return { ok: false, erro: e?.code === 'ENOENT' ? 'não existe' : `ilegível (${e?.code ?? e?.message})` }; }
  let bruto;
  try { bruto = JSON.parse(texto); } catch { return { ok: false, erro: 'não é JSON' }; }
  return validarPacote(bruto);
}

/** `mod/temas/nomes/<p>.json`, senão `<raiz>/.harness/temas/nomes/<p>.json`; inválido ou inexistente ⇒ `terra-media` e aviso. */
function carregarPacote(nome, raiz, avisos) {
  const motivos = [];
  for (const arquivo of [join(MOD_NOMES, `${nome}.json`), ...(raiz === null ? [] : [join(raiz, '.harness', 'temas', 'nomes', `${nome}.json`)])]) {
    const r = lerPacoteDe(arquivo);
    if (r.ok) return r.pacote;
    motivos.push(r.erro);
  }
  if (nome === PACOTE_PADRAO) throw new Falha('pacote_fabrica_invalido', `o pacote de fábrica ${PACOTE_PADRAO} não valida (${motivos[0]})`);
  const distinto = motivos.find((m) => m !== 'não existe');
  avisos.push(`pacote "${nome}" ${distinto === undefined ? 'não existe' : `inválido (${distinto})`}: usando ${PACOTE_PADRAO}`);
  return carregarPacote(PACOTE_PADRAO, raiz, avisos);
}

// ─────────────────────────────────────────────────────────────── estado

/**
 * GM-21 REQ-TIT-1 (DT13): título do card do PBI (`# ` depois do frontmatter) em `fluxo.mapeamento.FL1`, frontmatter `id` igual à entrega.
 * Sem pasta, sem card ou card sem `# ` ⇒ `null` (vale o título de hoje); 2 cards com o mesmo `id` ⇒ `null` e aviso.
 */
function tituloDoCard(raiz, cfg, id, idPadrao, avisos) {
  const fl1 = relativoSeguro(cfg?.fluxo?.mapeamento?.FL1);
  if (fl1 === null || raiz === null || id === null) return null;
  let idRe;
  try { idRe = new RegExp(idPadrao); } catch { idRe = /^[A-Z]+-\d+$/; }
  let nomes = [];
  try { nomes = readdirSync(join(raiz, fl1)).filter((n) => n.endsWith('.md')).sort(); } catch { return null; }
  const achados = [];
  for (const n of nomes) {
    const texto = lerTextoSeguro(join(raiz, fl1, n));
    const card = texto === null ? null : cardDe(n, texto, idRe);
    if (card !== null && card.id === id) achados.push(card);
  }
  if (achados.length > 1) { avisos.push(`card ambíguo: ${achados.length} cards com id ${id} em ${fl1}; título da spec`); return null; }
  const t = achados[0]?.titulo;
  return typeof t === 'string' && t !== '' ? t : null;
}

const tituloDe = (bytes) => {
  for (const linha of bytes.toString('utf8').split('\n')) {
    const m = /^# (.+)$/.exec(linha.replace(/\r$/, ''));
    if (m !== null) return m[1].trim() === '' ? null : m[1].trim();
  }
  return null;
};

/**
 * Agentes do stdin ⇒ `AgenteVivo[]`. Item que não é objeto ou sem `id` string é descartado; `id` repetido fica o 1º. Não array ⇒ `null`.
 * `nomes` (já validado por `validarStdinAgentes`, FIEL-3 d): `{agent_id: {nome, vistoEm}}` do `$.store` do mod; o agente com entrada leva `nome` e `vistoEm`.
 */
/** Status que contam como agente vivo (a regra de `painel-equipe.ts`, `STATUS_ATIVO`); só o `vivos` da fila usa. */
const STATUS_VIVO = new Set(['pending', 'running', 'waiting']);

function agentesDe(bruto, nomes = {}) {
  if (!Array.isArray(bruto)) return null;
  const vistos = new Set();
  const saida = [];
  for (const it of bruto) {
    if (!ehObj(it) || typeof it.id !== 'string' || it.id === '' || vistos.has(it.id)) continue;
    vistos.add(it.id);
    const atividadeMs = atividadeDoItem(it);
    saida.push({
      id: it.id,
      type: typeof it.type === 'string' ? it.type : '',
      description: typeof it.description === 'string' ? it.description : '',
      status: typeof it.status === 'string' ? it.status : 'desconhecido', // status desconhecido conta como vivo
      uso: usoDoItem(it),
      ...(atividadeMs === null ? {} : { atividadeMs }),
      ...(Object.hasOwn(nomes, it.id) ? { nome: nomes[it.id].nome, vistoEm: nomes[it.id].vistoEm } : {}),
    });
  }
  return saida;
}

function notificacaoDe(n) {
  if (!ehObj(n)) return null;
  if (typeof n.ts === 'string') return { ts: n.ts };
  if (typeof n.motivo === 'string') return { motivo: n.motivo };
  return null;
}

function modeloDoDiario(eventos) {
  if (eventos === null) return null;
  const o = ordenar(eventos);
  const lista = o.ok ? o.eventos : eventos;
  let modelo = null;
  for (const ev of lista) {
    if (ev?.tipo === 'custo.medicao' && ev.agente === 'orquestrador' && ehObj(ev.dados) && typeof ev.dados.modelo === 'string' && ev.dados.modelo !== '') modelo = ev.dados.modelo;
  }
  return modelo;
}

// ─────────────────────────────────────────────────────────────── fatos da trilha (GM-14 T18)

/** Nomes naturais das fontes (D-P13): o render os mostra em "não consegui ler <fonte>"; nunca nome de arquivo nem código. */
const FONTE = Object.freeze({ plano: 'o plano', specs: 'as specs', medir: 'o registro de medição do painel', gh: 'o GitHub', entregas: 'a lista de entregas', diarioDe: (id) => `o diário da ${id}` });
const ausenteFs = (e) => e?.code === 'ENOENT' || e?.code === 'ENOTDIR';

/** Branch do checkout da sessão; HEAD solto ou erro ⇒ `null` (não há branch a ler). */
function branchDe(cwd) {
  try {
    return execFileSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

/** `<ledgerDir>/<ID>.md` (padrão `docs/ledgers`), a mesma regra do `responder.mjs`. */
function temLedger(raiz, id, ledgerDir) {
  const dir = typeof ledgerDir === 'string' && ledgerDir !== '' && !ledgerDir.startsWith('/') && !ledgerDir.split('/').includes('..') ? ledgerDir : 'docs/ledgers';
  try { return lstatSync(join(raiz, dir, `${id}.md`)).isFile(); } catch { return false; }
}

/** Estado da entrega em palavras, só com fato: `N de M tasks integradas` | `tasks todas integradas`; sem `plano.json` legível ⇒ `null`. */
function estadoEmPalavras(dir, eventos) {
  let tasks;
  try {
    const j = JSON.parse(readFileSync(join(dir, 'plano.json'), 'utf8'));
    if (!ehObj(j) || !Array.isArray(j.tasks)) return null;
    tasks = j.tasks.map((t) => t?.id).filter((x) => typeof x === 'string');
  } catch {
    return null;
  }
  if (tasks.length === 0) return null;
  // GM-15 T9 (REQ-ENT-2): adiada e cortada saem do alvo (o mesmo denominador do PRONTO)
  let n = 0;
  let alvo = 0;
  for (const id of tasks) {
    const r = estadoDe(eventos.filter((e) => TIPOS_DE_TASK.includes(e?.tipo) && e?.dados?.task === id));
    const est = 'invalido' in r ? null : r.estado;
    if (est === 'adiada' || est === 'cortada') continue;
    alvo++;
    if (est === 'integrada') n++;
  }
  return n === alvo ? 'tasks todas integradas' : `${n} de ${alvo} tasks integradas`;
}

/**
 * Pontos de atividade `{id, data}` (pendência T14/T15: a MESMA regra do `responder.mjs`): 1 por `ts` distinto de cada entrega de
 * `.harness/entregas/` fora das pastas `_*`. Diário ilegível ⇒ a fonte entra em `fontes` (nunca lista vazia calada). `ultima` = a de `ts` mais recente.
 * `diarios` (GM-15 T30, h.1): os eventos de cada entrega lida, para medir o fechamento das anteriores sem reler.
 */
function atividades(raiz, fontes) {
  const base = join(raiz, '.harness', 'entregas');
  let nomes;
  try {
    nomes = readdirSync(base).filter((n) => !n.startsWith('_')).sort();
  } catch (e) {
    if (!ausenteFs(e)) fontes.push(FONTE.entregas);
    return { ultimas: [], ultima: null, diarios: [], handbacks: {}, semId: null };
  }
  const ultimas = [];
  const diarios = [];
  const handbacks = Object.create(null);
  let ultima = null;
  for (const id of nomes) {
    const dir = join(base, id);
    try { if (!lstatSync(dir).isDirectory()) continue; } catch { continue; }
    const lido = lerEstrito(dir);
    if (!lido.ok) { fontes.push(FONTE.diarioDe(id)); continue; }
    diarios.push({ id, eventos: lido.eventos });
    handbacksDe(lido.eventos, handbacks);
    const vistos = new Set();
    let maior = null;
    for (const e of lido.eventos) {
      if (typeof e?.ts !== 'string' || vistos.has(e.ts)) continue;
      vistos.add(e.ts);
      ultimas.push({ id, data: e.ts });
      if (maior === null || e.ts > maior) maior = e.ts;
    }
    if (maior !== null && (ultima === null || maior > ultima.data)) ultima = { id, data: maior, dir, eventos: lido.eventos };
  }
  // GM-20 REQ-FAN-1: o `_sem-id` (fora do filtro acima) só entra aqui, para estes ids; ausente ≠ corrompido
  const semId = join(base, '_sem-id');
  let temSemId = false;
  try { temSemId = lstatSync(semId).isDirectory(); } catch (e) { if (!ausenteFs(e)) fontes.push(FONTE.diarioDe('_sem-id')); }
  let eventosSemId = null;
  if (temSemId) {
    const lido = lerEstrito(semId);
    if (lido.ok) { handbacksDe(lido.eventos, handbacks); eventosSemId = lido.eventos; }
    else fontes.push(FONTE.diarioDe('_sem-id'));
  }
  // `semId` (GM-33 T30 r1): os eventos do `_sem-id` para a marca de sessão auxiliar; fora de `diarios` para não entrar nas contas por entrega
  return { ultimas, ultima: ultima === null ? null : { id: ultima.id, estado: estadoEmPalavras(ultima.dir, ultima.eventos) }, diarios, handbacks, semId: eventosSemId };
}

/** GM-20 REQ-FAN-1: acumula em `saida` o hand-back mais recente de cada id; a regra (o mais novo vale, `ts` ilegível vale `Infinity`) é `handbacksDoDiario` do núcleo, uma só. */
function handbacksDe(eventos, saida) {
  for (const [id, ms] of handbacksDoDiario(eventos)) saida[id] = Math.max(Object.hasOwn(saida, id) ? saida[id] : -Infinity, ms);
}

/** `gh` da entrega pelo `.harness/painel-medir.json` (T11; `estado` só lê): ausente ⇒ `nunca`; corrompido ⇒ `nunca` + fonte que falhou; `falhou` ⇒ o GitHub. */
export function ghDe(raiz, chave, fontes) {
  let texto;
  try {
    texto = readFileSync(join(raiz, '.harness', 'painel-medir.json'), 'utf8');
  } catch (e) {
    if (!ausenteFs(e)) fontes.push(FONTE.medir);
    return 'nunca';
  }
  let j;
  try { j = JSON.parse(texto); } catch { fontes.push(FONTE.medir); return 'nunca'; }
  if (!ehObj(j)) { fontes.push(FONTE.medir); return 'nunca'; }
  const it = j[chave];
  if (it === undefined) return 'nunca';
  if (!ehObj(it) || (it.gh !== 'ok' && it.gh !== 'falhou')) { fontes.push(FONTE.medir); return 'nunca'; }
  if (it.gh === 'falhou') fontes.push(FONTE.gh);
  return it.gh;
}

/**
 * GM-15 T33 (g.17): o pacote de nomes vigente da sessão, de onde o mod o grava (`.harness/contexto/<sessao>.json`, campo `pacote`). A sessão dada (`--sessao` ou o
 * `session_id` do mod) vale com qualquer idade; sem ela, só a leitura mais recente do mod (`fonte: mod`, até 10 min). Fora da forma, ilegível ou ausente ⇒ `null`.
 */
const JANELA_PACOTE_MS = 600_000;
function pacoteVigente(raiz, sessao, agoraMs) {
  const dir = join(raiz, '.harness', 'contexto');
  const ler = (arq) => {
    try {
      const j = JSON.parse(readFileSync(arq, 'utf8'));
      return ehObj(j) && typeof j.pacote === 'string' && PACOTE_RE.test(j.pacote) ? { pacote: j.pacote, fonte: j.fonte, emMs: Date.parse(j.em) } : null;
    } catch { return null; }
  };
  if (typeof sessao === 'string' && SESSAO_RE.test(sessao)) return ler(join(dir, `${sessao}.json`))?.pacote ?? null;
  let melhor = null;
  let nomes = [];
  try { nomes = readdirSync(dir); } catch { return null; }
  for (const n of nomes) {
    if (!/^[A-Za-z0-9-]{1,128}\.json$/.test(n)) continue;
    const l = ler(join(dir, n));
    if (l !== null && l.fonte === 'mod' && Number.isFinite(l.emMs) && agoraMs - l.emMs <= JANELA_PACOTE_MS && l.emMs - agoraMs <= 5_000 && (melhor === null || l.emMs > melhor.emMs)) melhor = l;
  }
  return melhor === null ? null : melhor.pacote;
}

/**
 * GM-15 T19 (REQ-POU-4): o sinal do loop automático da `sessao` (`.harness/contexto/loop-dinamico.<sessao>.json` da raiz principal, gravado pelo mod a cada Stop):
 * `armado` | `ausente`, só da própria sessão, na forma do mod e fresco (o frescor é do consumidor, contrato da T17: o mesmo `SINAL_FRESCO_MS` do Stop; futuro além de
 * 5 min também não vale). Sem sessão, sem mod, sem arquivo, `nao_conferivel`, corrompido, velho ou de outra sessão ⇒ `null` (não conferível: o painel não muda nada).
 */
export function loopDaSessao(raiz, sessao, agoraMs, mod = MOD_GABARITO) {
  if (mod === null || typeof mod?.arquivoSinalLoop !== 'function' || typeof mod?.interpretarSinalLoop !== 'function') return null;
  try {
    const arquivo = mod.arquivoSinalLoop(sessao);
    if (arquivo === null) return null;
    const s = mod.interpretarSinalLoop(readFileSync(join(raiz, '.harness', arquivo), 'utf8'), sessao);
    if (s.estado !== 'armado' && s.estado !== 'ausente') return null;
    const em = Date.parse(s.em);
    return Number.isFinite(em) && agoraMs - em <= SINAL_FRESCO_MS && em - agoraMs <= 5 * 60_000 ? s.estado : null;
  } catch {
    return null;
  }
}

/** A medição do pouso de `loop.mjs proxima` (`medicaoDoPouso`) para a sessão do painel, mais a de cada sessão que retomou depois do pouso (`sessoesDeRetomada`). */
function medicaoDoPainel(raiz, sessao, x, eventos, agoraMs) {
  const m = medicaoDoPouso(raiz, sessao, x, agoraMs);
  for (const id of sessoesDeRetomada(eventos)) m.leituras.push(...medicaoDoPouso(raiz, id, x, agoraMs).leituras);
  return m;
}

/**
 * GM-26 T9 (REQ-POU-1): o motivo da base alta em `parar` (a conversa seguinte repetiu a base alta, sem task entre as duas), pela MESMA leitura de contexto do `proxima` (`contextoDaSessao`) e pelo MESMO texto
 * (`textoBaseAlta`): task nova espera, e o painel diz por quê em 1 linha. `null` fora de `parar`, sem leitura própria fresca ou sem sessão.
 */
function baseAltaDoPainel(raiz, sessao, x, agoraMs) {
  const ctx = contextoDaSessao(raiz, sessao, undefined, agoraMs, x);
  return ctx.baseAlta?.situacao === 'parar' ? textoBaseAlta(ctx.baseAlta, ctx.config) : null;
}

/** `session_id` do mod (stdin de `--agentes`), a mesma leitura e a mesma forma (`SESSAO_RE`) do `medir`; sem ele, ou fora da forma, a trilha nunca liga por resposta (falha fechada). */
export function sessaoDoMod(agentes) {
  const s = agentes?.session_id ?? agentes?.sessao?.session_id;
  return typeof s === 'string' && SESSAO_RE.test(s) ? s : null;
}

/**
 * T47: a projeção de uma entrega NÃO identificada (publicada) mostra o que o plano ausente mostraria (sem PRONTO, `modo`/`id`/`fase` da trilha,
 * `plano` vazio) e mantém do cálculo com o plano o que depende de casar eventos e vivos com as tasks (parar, AGORA, depende, atenção, recente).
 * `comPlano` e `semPlano` vêm do mesmo `projetar`, com as mesmas entradas.
 */
function semPlanoNaApresentacao(comPlano, semPlano, entrada) {
  if (!ehObj(comPlano) || !ehObj(semPlano)) return comPlano;
  const saida = { ...comPlano, modo: semPlano.modo, id: semPlano.id, pronto: semPlano.pronto, fase: semPlano.fase, plano: semPlano.plano };
  // o sufixo da FASE diz o que o AGORA diz: a ação do vivo casado (do cálculo com o plano), não a descrição crua do vivo sem task
  const crua = semPlano.agora?.agentes?.[0]?.acao;
  const casada = comPlano.agora?.agentes?.[0]?.acao;
  if (ehObj(saida.fase) && Array.isArray(saida.fase.sufixo) && typeof crua === 'string' && typeof casada === 'string') {
    const tira = (a) => a.replace(/ \(registrado\)$/, '');
    saida.fase = { ...saida.fase, sufixo: saida.fase.sufixo.map((x) => (typeof x === 'string' && x.endsWith(`: ${tira(crua)}`) ? `${x.slice(0, x.length - tira(crua).length)}${tira(casada)}` : x)) };
  }
  // a MESMA regra de `projetarNovo` (painel.ts), sobre o estado do cálculo com o plano e o `modo` da apresentação
  saida.umaLinha = umaLinhaDe(saida, entrada?.ultima);
  return saida;
}

/**
 * GM-32 T18 (REQ-GRD-3): o que `.harness/PAUSAR` diz, com as MESMAS funções da guarda (`raizesDePausa`, `existePausar`, `lerPausa`, `autorDaPausa`): o que o painel chama de pausa do
 * orquestrador é o que a guarda deixa a Sombra rodar. Chamada só com `pausado(c)` verdadeiro (o arquivo existe em alguma raiz). `autor` `orquestrador` só se TODA pausa existente é dele
 * e nenhum ponteiro de worktree ficou ilegível; o resto é do dono. Motivo e `em` são os da pausa que decide: a do dono, se há alguma; senão a primeira. Nunca lança (o que não se lê é do dono).
 */
export function pausaDoPainel(c) {
  const dono = { autor: 'dono', motivo: null, em: null };
  try {
    const { raizes, ilegivel } = raizesDePausa(raizPorFs(c.raiz), raizPorFs(c.cwd));
    const lidas = raizes.filter(existePausar).map(lerPausa);
    if (ilegivel || lidas.length === 0) return dono;
    const decide = lidas.find((x) => x.autor === 'dono') ?? lidas[0];
    return { autor: autorDaPausa({ raizes, ilegivel }) ?? 'dono', motivo: decide.motivo, em: decide.em };
  } catch {
    return dono;
  }
}

/**
 * GM-36 T8 r2 (REQ-DNO-4): a base da entrega que vai à trilha (`FatosTrilha.baseEntrega`) e ao aviso de PR mesclada fora dela: a DECLARADA (`entrega.base` válida em origin/HEAD ou, na falta,
 * no HEAD, o que `lerBaseDaEntrega` resolve), ou `undefined`. Sem declaração a resolução cai em `main` por suposição (repo de `master`); suposição não filtra PR: nada muda em relação à 2.8.4.
 * Função única da decisão: o responder (T7) a importa. Nunca lança por config ruim.
 */
export function baseDaTrilha(raiz) {
  const lida = lerBaseDaEntrega(raiz, { lerConfigEntrega, resolverBaseEntrega });
  const base = lida.resolvida.base;
  return [lida.origin.cfg?.entrega?.base, lerConfigHead(raiz)?.entrega?.base].includes(base) ? base : undefined;
}

/**
 * Monta o estado do painel. `opts`: `agentes` (objeto do stdin; ausente = sem `--agentes`, equipe só do diário), `pacote`, `entrega`, `agoraMs`
 * (um só `Date.now()` por execução), `env` (padrão `process.env`), `fuso`, `diario` (deps de `lerDiarioEstavel`), `preparar` (troca `prepararLeitura`, para contar chamadas), `donas` (troca `situacoesDasDonas`, a leitura da dona de cada task em voo) `projetar` (troca `projetarPainel`, para ler a entrada) e `projetoDeps` (troca o `git worktree list` da visão de projeto). Nunca lança: `{ok:true, estado, avisos}`
 * ou `{ok:false, erro, mensagem}`.
 *
 * GM-14 T18 (REQ-GLB-1, FIEL-10 b/e): num repo git NUNCA devolve `sem_loop`/`plano_ausente`/`entrega_nao_inferida`. Sem plano ⇒ FASE pela trilha;
 * branch sem ID ⇒ diário de `_sem-id`; fora de repo ⇒ `modo: 'fora'`. Sempre passa `fatos` (FatosTrilha: branch, idPadrao, specs de `lerSpecs`,
 * plano, ledger, gh de `painel-medir.json`, `ultimas`, `sessao` do stdin) a `projetarPainel` e as fontes que falharam em `fontesFalhas`.
 */
export function estadoDoPainel(cwd, opts = {}) {
  const avisos = [];
  try {
    const agoraMs = opts.agoraMs ?? Date.now();
    const env = opts.env ?? process.env;
    const fontes = [];

    // raiz e entrega: fora de repo ⇒ `fora`; branch sem ID ⇒ `_sem-id` (a mesma regra de raiz do loop)
    let raiz = null;
    try {
      raiz = contexto(cwd, { entrega: opts.entrega ?? '_sem-id' }).raiz;
    } catch (e) {
      // GM-28 T4 (REQ-MIU-1): git que não roda (`git_indisponivel`: licença do Xcode, executável ausente) mostra o mesmo que mostrava antes (`fora`), com a causa no aviso; o painel não cai.
      if (e?.erro === 'git_indisponivel') avisos.push(String(e.message).slice(0, 500));
      else if (e?.erro !== 'fora_de_repo') throw e;
    }
    const origin = raiz === null ? { cfg: null, fonte: 'nenhuma', invalida: false } : lerConfigOrigin(raiz);
    if (origin.invalida === true) avisos.push(`config de origin/HEAD inválida (${origin.motivo})`);
    const idPadrao = idPadraoDe(raiz ?? cwd); // a regra do loop (lib/config.mjs), sem cópia
    const branch = raiz === null ? null : branchDe(cwd);
    const id = opts.entrega ?? idDaBranch(branch, idPadrao);
    const c = raiz === null ? null : { cwd, raiz, entrega: id ?? '_sem-id', dirEntrega: dirEntrega(raiz, id ?? null), sessao: 'loop' };

    // GM-15 T9 (REQ-ENT-2): o plano é relido a cada leitura; `plano.json` inválido NÃO derruba o estado (o mod guardaria o último, o plano velho): vai sem
    // plano, com o motivo em `planoInvalido` ("?" na FASE) e "o plano" nas fontes que falharam (o DEPENDE diz "?"); o motivo inteiro vai nos avisos
    let plano = null;
    let planoInvalido = null;
    if (c !== null && id !== null) {
      try {
        plano = carregarPlano(c);
      } catch (e) {
        if (e?.erro === 'plano_invalido') {
          planoInvalido = String(e.message ?? '').replace(/^\S*plano\.json:? ?/, '') || 'plano.json ilegível';
          fontes.push(FONTE.plano);
          avisos.push(`plano: ${e.message}`);
        } else if (e?.erro !== 'plano_ausente') throw e;
      }
    }
    const lido = c === null ? { eventos: [] } : lerDiarioEstavel(c.dirEntrega, opts.diario);
    const eventos = lido.eventos;

    // DP-3 aj. 4: specs (com e sem plano) do checkout da sessão, o mesmo de `aprovarSpec`/`lerSpecs` do loop; diário na raiz principal
    let sessaoRaiz = null;
    let specs = [];
    if (raiz !== null) {
      try { sessaoRaiz = checkoutDaSessao(cwd); } catch (e) {
        // GM-28 T4 r3 (REQ-MIU-1): git que não roda só aqui (`git_indisponivel`): o painel não cai; diário e plano vêm da raiz principal, as specs contam como fonte não lida
        // (nunca as da raiz principal no lugar: daria a spec de outra branch) e a causa vai no aviso. Outro erro (com ou sem código) recusa, como antes.
        if (e?.erro !== 'git_indisponivel') throw e;
        avisos.push(String(e.message).slice(0, 500));
        fontes.push(FONTE.specs);
      }
      if (sessaoRaiz !== null) {
        try { specs = lerSpecs(sessaoRaiz, idPadrao); } catch (e) { if (typeof e?.erro !== 'string') throw e; fontes.push(FONTE.specs); }
      }
    }
    const ativ = raiz === null ? { ultimas: [], ultima: null, diarios: [], handbacks: {}, semId: null } : atividades(raiz, fontes);
    // GM-15 T8 (REQ-ENT-1 d): a entrega encerrada que o painel mostra: a da branch (ou `--entrega`); sem ela, a última conhecida (a do "sem entrega em
    // curso · última"). A próxima: spec com PBI sem encerramento mais nova ⇒ ideias anotadas na entregue ⇒ nenhuma (regra de `proximaEntrega`).
    const daEntregue = id !== null ? { id, eventos } : ativ.ultima === null ? null : { id: ativ.ultima.id, eventos: ativ.diarios.find((x) => x.id === ativ.ultima.id)?.eventos ?? null };
    const entregue = daEntregue === null ? null : entregueDe(daEntregue.eventos, daEntregue.id);
    const encerradas = new Set(ativ.diarios.filter((x) => encerramentoDe(x.eventos, x.id).encerrada).map((x) => x.id));
    const proxima = entregue === null ? null : proximaEntrega(specs, encerradas, daEntregue.eventos);
    const gh = raiz === null ? 'nunca' : ghDe(raiz, id !== null && c.dirEntrega.endsWith(id) ? id : '_sem-id', fontes);
    const sessaoMod = sessaoDoMod(opts.agentes);
    // GM-33 T30 r1 (#99, emenda 18): a marca de sessão auxiliar vale para a sessão em QUALQUER diário; a leitura (já feita acima, sem ler mais nada do disco) é a função única de `perguntas.ts`
    const auxiliar = sessaoMod === null ? undefined : sessaoAuxiliarEm([...ativ.diarios.map((x) => x.eventos), ...(ativ.semId === null ? [] : [ativ.semId]), ...(Array.isArray(eventos) ? [eventos] : [])], sessaoMod);
    // GM-36 T8 (REQ-DNO-4): a base DECLARADA da entrega (`baseDaTrilha`; sem declaração, `undefined`), lida uma vez; vai aos `fatos` (a trilha) e ao aviso de PR mesclada fora dela
    const baseEntrega = raiz === null ? undefined : baseDaTrilha(raiz);
    const fatos = {
      branch, idPadrao, specs, plano: plano === null ? null : { tasks: plano.tasks.map((t) => t.id) },
      ...(baseEntrega === undefined ? {} : { baseEntrega }),
      ledger: raiz !== null && id !== null && temLedger(raiz, id, origin.cfg?.fluxo?.ledgerDir), gh, ultimas: ativ.ultimas, sessao: sessaoMod,
      ...(auxiliar === undefined ? {} : { auxiliar }),
    };

    // FIEL-1 b / spec:53: sem `--entrega`, o plano só entra na projeção quando a trilha liga a entrega (PR mergeado com a branch sozinha não liga:
    // nada de PRONTO "N de N integradas" de uma entrega não identificada; a trilha segue vendo o plano em `fatos`)
    // T47: o plano descartado segue sendo o que casa os eventos de task do diário e os vivos (FIEL-3 a): sem ele, T1 não está no plano e o diário vira
    // `diario_invalido`. Ele só não aparece em PRONTO/modo/id/fase (a regra de "publicada" é a de `trilhaDe`, a única).
    // GM-21 DT1: com task aberta no plano, a fase PR de `trilhaDe` não é cumprida pelo PR mergeado: a entrega segue identificada e o plano NÃO é descartado aqui.
    const planoDoDiario = plano;
    // GM-21 DT1 (r1 MAJOR-1): o aviso de PR mergeado que não publica por causa do plano aberto sai AQUI (onde o dono lê), sem estado: a cada leitura enquanto vale
    if (plano !== null && id !== null && eventos !== null) {
      const av = avisoDePlanoAberto(eventos, id, idPadrao, { tasks: plano.tasks.map((t) => t.id) });
      if (av !== null) avisos.push(`PR #${av.pr} mergeado não encerra a ${id}: tasks abertas ${av.abertas.join(', ')}; se a entrega acabou, /gabarito-mestre:encerrar ${id} ${av.pr}`.slice(0, 300));
    }
    // GM-33 T31 r1 (#97, REQ-MIU-1, emenda 3): o PR casado só pelo título não publica e vira aviso AQUI (o mod descarta a saída do `medir`); com plano aberto o aviso acima já fala
    if (id !== null && eventos !== null && !(plano !== null && planoAberto(plano.tasks.map((t) => t.id), eventos))) {
      const n = prSoPeloTitulo(eventos, id, baseEntrega ?? 'main'); // a base da entrega, a mesma do `medir`
      if (n !== null) avisos.push(`PR #${n} da entrega ${id} casado só pelo título: não publica a entrega; para confirmar, rode /gabarito-mestre:encerrar ${id} ${n}`.slice(0, 300));
      // GM-36 T8 (REQ-DNO-4, #150): a PR da branch que entrou só em outra base (`next`) não publica; o item da release segue e o aviso diz onde ela entrou e o comando para depois do merge.
      // Só o que o painel mostra: `entregaPublicada` (a guarda e o relógio) não muda. Com plano aberto o aviso de plano aberto já fala (como o do título, acima).
      // Com a PR casada só pelo título já avisada acima, este cala (a entrega entrou e o aviso do título já traz o comando).
      const fora = n === null ? prForaDaBaseDaEntrega(eventos, id, idPadrao, baseEntrega) : null;
      if (fora !== null) avisos.push(`PR #${fora.pr} da entrega ${id} entrou em ${fora.base}, falta ${baseEntrega}; depois do merge, rode /gabarito-mestre:encerrar ${id} <PR do merge>`.slice(0, 300));
    }
    const descartado = plano !== null && opts.entrega === undefined && eventos !== null && trilhaDe(fatos, eventos).identificada !== true;
    if (descartado) plano = null;

    // spec: sha e título dos MESMOS bytes (com plano: `plano.spec`; sem plano: a única de `lerSpecs` com o PBI da entrega)
    let specSha = null;
    let titulo = null;
    if (plano !== null && typeof plano.spec === 'string' && plano.spec !== '') {
      // sem o checkout da sessão (git parado) a spec não se lê: a causa já está nos avisos e a fonte em `fontes`; specSha e título ficam null
      const s = sessaoRaiz === null ? null : lerSpec(sessaoRaiz, plano);
      if (s === null) { /* não lida */ } else if (s.ok) { specSha = s.sha256; titulo = tituloDe(s.bytes); } else avisos.push(`spec: ${s.erro} (${s.mensagem})`);
    } else if (id !== null) {
      const daEntrega = specs.filter((s) => s.pbi === id);
      if (daEntrega.length === 1 && daEntrega[0].titulo !== '') titulo = daEntrega[0].titulo;
    }

    // GM-21 DT13: o título do card do PBI vale antes do da spec
    titulo = tituloDoCard(sessaoRaiz, origin.cfg, id, idPadrao, avisos) ?? titulo;

    // origem: política (GM-15 T36: o teto de consultas à Sombra saiu; `sombra.teto` é ignorado)
    const config = lerConfigEntrega(origin.cfg);
    avisos.push(...config.erros);
    const efetiva = politicaEfetiva(config, plano?.politica_entrega);
    if (!efetiva.ok) avisos.push(`política de entrega: ${efetiva.mensagem}`);
    const politica = efetiva.ok
      ? { politica: efetiva.politica, dias: efetiva.janela?.dias ?? null }
      : { politica: config.politica, dias: config.janela?.dias ?? null };

    // fuso do processo
    const fusoBruto = opts.fuso !== undefined ? opts.fuso : Intl.DateTimeFormat().resolvedOptions().timeZone;
    let fuso = 'UTC';
    if (typeof fusoBruto === 'string' && fusoBruto !== '' && fusoValido(fusoBruto) === fusoBruto) fuso = fusoBruto;
    else avisos.push(`fuso ${JSON.stringify(fusoBruto ?? null)} ausente ou inválido: usando UTC`);

    // stdin (só quando o chamador passou --agentes)
    const comAgentes = opts.agentes !== undefined && opts.agentes !== null;
    const sessao = comAgentes && ehObj(opts.agentes.sessao) ? opts.agentes.sessao : {};
    // FIEL-3 d, FIEL-6 a, FIEL-11: `nomes`, `encerrados`, `acoes`, `segundoPlano`; ausente = vazio, fora do contrato = falha (nunca vazio calado)
    const extras = comAgentes ? validarStdinAgentes(opts.agentes) : null;
    if (extras !== null && !extras.ok) throw new Falha('stdin_invalido', extras.erro);
    const agentes = comAgentes ? agentesDe(opts.agentes.agentes, extras.valor.nomes) : null;

    // x: o do stdin vence o do env (o mod conhece o X que ele passa)
    const xBruto = sessao.x === undefined || sessao.x === null ? env.GABARITO_POUSO_X : typeof sessao.x === 'number' ? String(sessao.x) : typeof sessao.x === 'string' ? sessao.x : '?';
    const x = lerX(xBruto);
    if (x.aviso !== null) avisos.push(x.aviso);

    // pacote: flag > stdin > terra-media
    let nomePacote = PACOTE_PADRAO;
    if (opts.pacote !== undefined) nomePacote = opts.pacote;
    else if (typeof sessao.pacote === 'string') {
      if (PACOTE_RE.test(sessao.pacote)) nomePacote = sessao.pacote;
      else avisos.push(`sessao.pacote ${JSON.stringify(sessao.pacote.slice(0, 40))} fora da forma: usando ${PACOTE_PADRAO}`);
    } else if (raiz !== null) {
      // g.17: sem pacote no pedido, o da sessão (o que o mod gravou), não o de fábrica
      nomePacote = pacoteVigente(raiz, opts.sessao ?? sessaoMod, agoraMs) ?? PACOTE_PADRAO;
    }
    const pacote = carregarPacote(nomePacote, raiz, avisos);

    // decisão de entrega: só com plano e o loop em `concluir` (custo); sem efeito
    let decisaoEntrega = null;
    if (plano !== null && eventos !== null && eventos.length > 0) {
      const ord = ordenar(eventos);
      if (ord.ok && proximaAcao(plano, eventos, SINAIS_NEUTROS).tipo === 'concluir') {
        const r = (opts.preparar ?? prepararLeitura)(cwd, { entrega: c.entrega, agoraMs });
        if (r.ok) decisaoEntrega = decisaoDe(r.p);
        else if (r.erro !== 'entrega_em_curso' && r.erro !== 'entrega_incompleta') avisos.push(`decisão de entrega não lida: ${r.erro} (${r.mensagem})`);
      }
    }

    // GM-15 T33 (emenda 5): a MESMA medição do `loop.mjs proxima` (`medicaoDoPouso`): a leitura própria da sessão que pergunta (`--sessao`, senão o `session_id` do mod),
    // fresca até 120 s; mais a leitura das sessões que retomaram depois do pouso (g.18). Sem sessão ou fora de repo ⇒ sem medição ⇒ a regra sem mod.
    const sessaoPouso = opts.sessao ?? sessaoMod;
    const medicaoPouso = raiz === null || sessaoPouso === null ? undefined : medicaoDoPainel(raiz, sessaoPouso, x.x, eventos, agoraMs);
    const baseAlta = raiz === null || sessaoPouso === null ? null : baseAltaDoPainel(raiz, sessaoPouso, x.x, agoraMs);
    // GM-31 T11 (REQ-FIL-1): a fila do orquestrador é a MESMA conta do `proxima` e do Stop (`filaDaRaiz`, que só lê). Falhou ⇒ aviso e painel sem a linha, nunca "fila vazia".
    // GM-32 T44 (REQ-DNO-1): a sessão que o painel conhece (`--sessao`, senão o `session_id` do mod) vai à fila (`c.sessaoDoContexto`, a leitura de `fila listar`) e ao lote do dono (`configLote.sessao`):
    // o item da dona ilegível não aparece para a própria dona e aparece para outra sessão e para o painel que não conhece a sua (`null`). O painel não lê o ambiente.
    const configLote = { ...configDoLote(origin, config), sessao: sessaoPouso };
    let fila;
    if (c !== null && eventos !== null) {
      try {
        const vivos = agentes === null ? 0 : agentes.filter((a) => a.status === 'desconhecido' || STATUS_VIVO.has(a.status)).length;
        fila = filaDaRaiz({ c: { ...c, sessaoDoContexto: sessaoPouso ?? undefined }, plano: descartado ? planoDoDiario : plano, eventos, cfgLote: configLote, vivos }).itens;
      } catch (e) {
        avisos.push(`fila do orquestrador não lida: ${String(e instanceof Error ? e.message : e).slice(0, 120)}`);
      }
    }
    // GM-27 T35 (REQ-DNO-1, REQ-DNO-2): a dona de cada task em voo, a MESMA conta do `proxima` e do Stop (`situacoesDasDonas`, por UMA leitura da tabela de processos). A leitura que falha
    // não dá a dona por morta: toda task do plano conta como `viva` (D6) e sai um aviso; a trava longa só vem de dona que se leu. `opts.donas` troca a leitura (teste).
    let donos;
    const planoDonas = descartado ? planoDoDiario : plano;
    if (planoDonas !== null && eventos !== null) {
      try {
        const lida = (opts.donas ?? situacoesDasDonas)({ plano: planoDonas, eventos, sessao: sessaoPouso ?? undefined, env });
        donos = lida.donos;
        for (const a of lida.aviso ?? []) avisos.push(`dona da task: ${a}`);
      } catch (e) {
        donos = Object.fromEntries((Array.isArray(planoDonas.tasks) ? planoDonas.tasks : []).map((t) => [t.id, 'viva']));
        avisos.push(`dona da task não lida: ${String(e instanceof Error ? e.message : e).slice(0, 120)}; toda task em voo conta como de dona viva`);
      }
    }
    const entrada = {
      decisaoEntrega,
      pausado: c === null ? false : pausado(c),
      ...(c !== null && pausado(c) ? { pausa: pausaDoPainel(c) } : {}), // GM-32 T18 (REQ-GRD-3): quem pausou, o motivo e desde quando
      contexto: { percent: numero(sessao.percent), tokens: numero(sessao.tokens), window: numero(sessao.window) },
      limites: { h5: numero(sessao.h5), d7: numero(sessao.d7) },
      x: x.x,
      agentes,
      ...(extras !== null ? { handbacks: ativ.handbacks, encerrados: extras.valor.encerrados, acoes: extras.valor.acoes, segundoPlano: extras.valor.segundoPlano } : {}),
      pacote,
      notificacao: notificacaoDe(sessao.notificacao),
      agoraMs,
      fuso,
      titulo,
      politica,
      entregaId: plano !== null ? c.entrega : id,
      modeloSessao: modeloDoDiario(eventos),
      specSha,
      configLote, // GM-15 T13: o lote do dono com a mesma leitura de origin que `loop.mjs proxima`
      ...(fila === undefined ? {} : { fila }),
      ...(donos === undefined ? {} : { donos }),
      fatos,
      fontesFalhas: fontes,
      fora: raiz === null,
      onboarding: raiz !== null && temOnboarding(raiz), // FIEL-14 h: o mesmo critério e a mesma leitura do cartão (config LOCAL)
      ultima: ativ.ultima,
      // h.1: o fechamento medido nas entregas anteriores do repo (da última integrada ao merge na main); sem medida ⇒ `null` e a faixa abre em "?"
      fechamentoS: fechamentoDasAnteriores(ativ.diarios, id),
      // Emenda 3: as etapas das entregas anteriores, para a previsão com menos de 3 integradas nesta entrega
      etapasAnteriores: etapasDasAnteriores(ativ.diarios, id),
      // ... e o ritmo delas (relógio por task integrada); sem ritmo medido o fallback mostra "?" (r2 MAJOR 1)
      ritmoAnterioresS: ritmoDasAnteriores(ativ.diarios, id),
      ...(medicaoPouso !== undefined ? { medicaoPouso } : {}),
      // GM-26 T9: o limite em tokens e o "medindo" saem da `medicaoPouso` (leitura já normalizada); a base alta em `parar` é o texto do `proxima`
      ...(baseAlta !== null ? { baseAlta } : {}),
      // GM-23 T9 (emenda 9): os diários das entregas de `serial_com` (a MESMA leitura do `proxima`); a regra é a de `dist/painel.js`
      ...(plano !== null && raiz !== null ? { leiturasOutras: leiturasOutras(raiz, plano) } : {}),
      // GM-15 T19 (REQ-POU-4): o sinal do loop da mesma sessão do pouso (`--sessao`, senão a do mod)
      loopDinamico: raiz === null || sessaoPouso === null ? null : loopDaSessao(raiz, sessaoPouso, agoraMs),
      entregue,
      proxima,
      // r1 MAJOR-2: a entregue só zera o diário projetado quando é a dele (branch com ID ou `--entrega`); a última conhecida não zera o `_sem-id`
      entregueDoDiario: id !== null,
      planoInvalido,
    };
    const projetar = opts.projetar ?? projetarPainel;
    const estado = projetar(descartado ? planoDoDiario : plano, eventos, entrada);
    const apresentado = descartado ? semPlanoNaApresentacao(estado, projetar(null, eventos, entrada), entrada) : estado;
    // GM-15 T32 (REQ-ENT-2 emenda 4): a visão de projeto (todas as worktrees) acima da de entrega; `temPlanoJson` = a entrega tem `plano.json` (item 4: sem ele, "fase não medida")
    let projeto = null;
    if (raiz !== null) {
      try {
        projeto = projetoDoRepo({ atual: sessaoRaiz ?? raiz, cfg: origin.cfg, idPadrao, agoraMs, fuso, deps: opts.projetoDeps });
        avisos.push(...projeto.avisos);
      } catch (e) {
        avisos.push(`visão de projeto não lida: ${String(e instanceof Error ? e.message : e).slice(0, 120)}`);
      }
    }
    return { ok: true, estado: { ...apresentado, projeto, temPlanoJson: planoDoDiario !== null || planoInvalido !== null }, avisos, decisoesSombra: decisoesDaSombra(eventos) };
  } catch (e) {
    if (e instanceof Falha || typeof e?.erro === 'string') return { ok: false, erro: e.erro, mensagem: e.message };
    return { ok: false, erro: 'erro_interno', mensagem: String(e instanceof Error ? e.message : e).slice(0, 200) };
  }
}

// ─────────────────────────────────────────────────────────────── main

/** `io` troca a saída, o aviso, o stdin (função ⇒ texto) e o relógio (testes em processo). */
export function main(argv, cwd = process.cwd(), io = {}) {
  const saida = io.saida ?? ((t) => process.stdout.write(t));
  const aviso = io.aviso ?? ((t) => process.stderr.write(t));
  const falha = (e) => {
    const erro = e instanceof Falha || typeof e?.erro === 'string' ? e : new Falha('erro_interno', String(e instanceof Error ? e.message : e).slice(0, 200));
    saida(`${JSON.stringify({ ok: false, erro: erro.erro, mensagem: erro.message })}\n`);
    return erro.rc ?? 1;
  };
  try {
    const { cmd, flags } = lerArgs(argv);
    if (cmd === 'medir') {
      // GM-14 T1: só o despacho. A T11 lê o stdin de `--agentes` e grava; o stub lança antes de qualquer leitura ou escrita.
      const r = medir(cwd, { agentes: flags.agentes === true });
      saida(`${JSON.stringify(r)}\n`);
      return r?.ok === true ? 0 : 1;
    }
    const agentes = flags.agentes === true ? lerEntradaAgentes((io.stdin ?? lerStdin)()) : undefined;
    const r = estadoDoPainel(cwd, { agentes, pacote: flags.pacote, entrega: flags.entrega, sessao: flags.sessao, agoraMs: io.agoraMs, projetoDeps: io.projetoDeps });
    if (!r.ok) return falha(new Falha(r.erro, r.mensagem));
    if (cmd === 'estado') {
      saida(`${JSON.stringify({ ok: true, estado: r.estado, avisos: r.avisos })}\n`);
      return 0;
    }
    if (cmd === 'texto' && flags.sombra === true) {
      const lista = r.decisoesSombra ?? [];
      for (const a of r.avisos) aviso(`painel: aviso: ${a}\n`);
      saida(`${lista.length === 0 ? 'nenhuma decisão da Sombra desde a sua última resposta' : lista.map((d) => `- ${d.id} ${d.frase}`).join('\n')}\n`);
      return 0;
    }
    const texto = paraTexto(
      renderPainel(r.estado, { preset: flags.preset ?? 'esquadrao', tema: flags.tema ?? 'mono', narracao: true, largura: flags.largura === undefined ? 80 : Number(flags.largura) }),
      flags.tema ?? 'mono',
    );
    for (const a of r.avisos) aviso(`painel: aviso: ${a}\n`);
    saida(`${texto}\n`);
    return 0;
  } catch (e) {
    return falha(e);
  }
}

if (ehEntrypoint(import.meta.url)) process.exitCode = main(process.argv.slice(2));
