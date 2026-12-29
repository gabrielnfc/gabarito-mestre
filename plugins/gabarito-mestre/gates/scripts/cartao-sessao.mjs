#!/usr/bin/env node
/**
 * ORQ-3 — cartão de sessão.
 *
 * Camada 1 de contexto: o que o orquestrador precisa saber ao abrir a sessão, em ≤ 40 linhas de cartão (no hook, mais o instantâneo do diário, ≤ LIMITE_CONTEXTO caracteres = 2k tokens) —
 * modelo resolvido e validade, branch/PBI/Epic/Iniciativa (cache offline ORQ-6 ou arquivo),
 * PBIs em voo, worktrees vivos, slots medidos (PAR-1), nível do doctor em cache (DOC-2, 24 h),
 * PBIs envelhecidos (FLX-8), ponteiro LER PRIMEIRO do ledger, versão instalada × plugin e
 * presença do superpowers (c). NUNCA inventa: PBI só quando a branch casa idPadrao; o resto
 * vem marcado (b). Sem onboarding (critério da guarda: harness.config.json em origin/HEAD ou local): uma linha, fail-open declarado (G9). Sempre sai 0 —
 * cartão que derruba a sessão é pior que cartão ausente.
 *
 * USO
 *   node cartao-sessao.mjs                                                       # texto do cartão
 *   node cartao-sessao.mjs --hook                                                # SessionStart: stdin JSON → duas vias; grava diário e marcador
 *   node cartao-sessao.mjs --root <dir> --plugin-root <dir> --json --agora <ISO> # teste
 */

import { readFileSync, readdirSync, existsSync, realpathSync, lstatSync, writeFileSync, renameSync, mkdirSync, unlinkSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { arg, ehEntrypoint } from '../lib/cli.mjs';
import { dirConfigClaude } from '../lib/config-claude.mjs';
import { lerJson, lerGuarda, lerConfigOrigin, idPadraoDe, estadoDaJanela, ehModeloDe1M, ARQUIVOS_JANELA, MOTIVO_ORIGIN_REFS_NAO_LIDAS, MOTIVO_ORIGIN_CONFIG_NAO_LIDA } from '../lib/config.mjs';
import { git, raizDoRepo, inferirPbi, PADROES } from '../lib/git.mjs';
import { diasEntre } from '../lib/datas.mjs';
import { medir, calcularSlots, lerCapacidade } from './capacidade.mjs';

export const MAX_LINHAS = 40;
/**
 * Teto do que o hook injeta: cartão + instantâneo SOMADOS. Meta da visão (R28, item 12): contexto fixo ≤ 2.000 tokens
 * por sessão, com instantâneo de 3.200 caracteres (~1,5k tokens). Razão medida no S7: 6.000 caracteres = 2.772 tokens.
 * 4329 = floor(2000 × 6000 / 2772); antes era 6.000 (≈ 2.772 tokens, 39 % acima da meta). Sobram 1.129 para o cartão.
 * O teste `T11 · teto de contexto` recalcula a conta a partir dos números do S7.
 */
export const LIMITE_CONTEXTO = 4329;
export const LIMITE_MENSAGEM_LINHAS = 3;
export const LIMITE_MENSAGEM_LINHA = 160;
export const LINHA_REDIGIDA = '[linha redigida: possível segredo]';
export const CACHE_DOCTOR_H = 24;
export const DOCTOR_TIMEOUT_MS = 20_000; // o hook tem 30 s
export const LINHA_SEM_ONBOARDING = 'GABARITO: harness sem onboarding — rode gabarito-instalar (fail-open declarado, G9)';
export const LINHA_INDISPONIVEL = 'GABARITO: cartão indisponível — fail-open declarado (G9)';
export const DEFAULTS = {
  fluxo: { ferramenta: 'arquivos', idPadrao: PADROES.idPadrao, ledgerDir: 'docs/ledgers', envelhecimentoDias: 3 },
  versionamento: { tiposComEscopoDePbi: PADROES.tiposComEscopoDePbi },
  orquestracao: { modelo: { politica: 'mais-potente', alias: '', resolvidoEm: '', validadeDias: 90 } },
};

const dias = (agora, iso) => {
  // `diasEntre` aceita número (ms); aqui só vale data ISO em texto — número vira "inválido" e o modelo, VENCIDO.
  if (typeof iso !== 'string') return null;
  const d = diasEntre(iso, agora);
  return Number.isNaN(d) ? null : d;
};
/** "AAAA-MM-DD HH:MM" no fuso LOCAL da máquina (F2-R10) — nunca `toISOString()` (UTC), que
 * cruza o dia perto da meia-noite local. */
const dataHoraLocal = (ms) => {
  const d = new Date(ms);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};

export const resolverRaiz = raizDoRepo;

/** Caracteres de controle (inclui \n, \r, ESC) e separadores de linha Unicode viram espaço: um campo nunca vira outra linha. */
export const limparLinha = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ');

// ────────────────────────────────────────────────────────────── puras

export { inferirPbi }; // movido para lib/git (mesma assinatura)

// `dist/trilha.js` ausente (instalação quebrada) não derruba o hook (F5): cai na regra antiga `inferirPbi`, sem gravar nada de errado.
let idDaBranch = null;
try { ({ idDaBranch } = await import('../dist/trilha.js')); } catch { /* fail-open */ }

/**
 * Entrega da branch, pela MESMA regra do `loop.mjs` (`idDaBranch` com `idPadraoDe`, fonte única; GM-15 hotfix): `hotfix/GM-15-alpha2` ⇒ GM-15.
 * `n` é o índice do worktree `wt/<PBI>-<n>`. Sem entrega ⇒ `null`. Sem `dist/trilha.js` ⇒ `inferirPbi` (degradado).
 */
function entregaDaBranch(branch, raiz) {
  const b = typeof branch === 'string' ? branch : null;
  if (idDaBranch === null) return inferirPbi(b, { fluxo: { idPadrao: idPadraoDe(raiz) } });
  const pbi = idDaBranch(b, idPadraoDe(raiz));
  const wt = /^wt\/.+-(\d+)$/.exec(b ?? '');
  return pbi === null ? null : { pbi, n: wt ? Number(wt[1]) : null };
}

/** Frontmatter YAML de uma chave por linha (`chave: valor`), sem aninhamento — é o que os templates de card usam. */
export function lerFrontmatter(texto) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(texto ?? ''));
  const out = {};
  if (!m) return out;
  for (const l of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(l);
    if (kv) out[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

/**
 * Estado de MOVIMENTO → chave de `fluxo.status.FL2`. A grafia canônica (plano-mestre, "Ledger") é a chave
 * (`em_execucao`); um ledger escrito à mão com o nome de coluna (`Em execução`, `Concluído`) é normalizado, não rejeitado:
 * trim + minúsculas + diacríticos removidos (NFD, faixa U+0300–U+036F) + espaço→`_`. `Concluído` → `concluido`.
 */
export function normalizarEstado(s) {
  return String(s ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, '_');
}

/** Linhas que os scripts leem no ledger (contrato): MOVIMENTO · BLOQUEADA · DISPATCH · ## LER PRIMEIRO. */
export function lerLedger(texto) {
  const datas = [];
  const avisos = [];
  let epicEstado = null;
  let dispatches = 0;
  let semSlots = 0;
  let linhaLerPrimeiro = null;
  String(texto ?? '').split(/\r?\n/).forEach((l, i) => {
    let m;
    // Tolerante: `<de>`/`<para>` podem ter espaço (`Em execução`); normalizarEstado devolve a chave.
    if ((m = /^MOVIMENTO FL2 (\S+) (.+?)→(.+?) (\d{4}-\d{2}-\d{2})\s*$/.exec(l))) {
      datas.push(m[4]);
      epicEstado = { epic: m[1], para: normalizarEstado(m[3]) };
    } else if ((m = /^BLOQUEADA (\d{4}-\d{2}-\d{2})(.*)$/.exec(l))) {
      datas.push(m[1]);
      if (!/dono:\s*\S/.test(m[2])) avisos.push(`BLOQUEADA sem dono (l.${i + 1})`);
    } else if ((m = /^DISPATCH Task \S+(.*)$/.exec(l))) {
      dispatches += 1;
      if (!/\bslots=\d+/.test(m[1])) semSlots += 1;
    } else if (/^## LER PRIMEIRO/.test(l) && linhaLerPrimeiro === null) {
      linhaLerPrimeiro = i + 1;
    }
  });
  if (semSlots) avisos.push(`${semSlots} dispatch sem medição (slots=)`);
  return { ultimaData: datas.sort().at(-1) ?? null, epicEstado, avisos, dispatches, linhaLerPrimeiro };
}

// ────────────────────────────────────────────────────────────── coleta

function contarWorktrees(root) {
  try {
    return Math.max(0, git(['worktree', 'list', '--porcelain'], root).split('\n').filter((l) => l.startsWith('worktree ')).length - 1);
  } catch {
    return null;
  }
}

function estadoSuperpowers(arquivo) {
  const j = lerJson(arquivo);
  if (!j || typeof j !== 'object' || !j.plugins || typeof j.plugins !== 'object') return 'desconhecido';
  return Object.keys(j.plugins).some((k) => k.startsWith('superpowers@')) ? 'presente (c)' : 'ausente (c)';
}

/** Cache do doctor (DOC-2). Ausente ou > 24 h → roda o doctor DO PLUGIN com --cache, dentro do timeout do hook. */
function doctorEmCache(root, pluginRoot, agora) {
  const f = join(root, '.harness', 'doctor-cache.json');
  const ler = () => {
    const c = lerJson(f);
    return c && typeof c === 'object' && c.em ? c : null;
  };
  let c = ler();
  const idadeH = c ? (agora - Date.parse(c.em)) / 3_600_000 : null;
  if (c && idadeH !== null && idadeH >= 0 && idadeH <= CACHE_DOCTOR_H) {
    return { nivel: c.nivel ?? null, declarado: c.declarado ?? null, em: c.em, fonte: `cache ${Math.round(idadeH)} h` };
  }
  const script = join(pluginRoot, 'gates', 'scripts', 'harness-doctor.mjs');
  const indisponivel = { nivel: null, declarado: null, em: null, fonte: 'indisponível' };
  if (!existsSync(script)) return c ? { nivel: c.nivel ?? null, declarado: c.declarado ?? null, em: c.em, fonte: 'cache vencido (doctor do plugin não encontrado)' } : indisponivel;
  const emAntes = c?.em ?? null; // I1: só chamamos de "recalculado agora" se o `em` do cache realmente mudou.
  try {
    // realpath: o guarda de entrypoint do doctor agora já compara com realpath (T9b) — este realpathSync
    // aqui é redundante para o doctor, mas inofensivo, e continua útil caso `script` chegue por um symlink
    // que o próprio doctor não veria (ex.: pluginRoot resolvido a partir de um caminho symlinkado).
    execFileSync(process.execPath, [realpathSync(script), '--json', '--cache'], { cwd: root, stdio: 'ignore', timeout: DOCTOR_TIMEOUT_MS });
  } catch {
    /* exit 1 = repo mente; o cache foi gravado antes do exit. Timeout ou crash: cai no `ler()` abaixo —
       e como o doctor quebrado (crash/timeout) NUNCA chega a gravar, `em` continua o de antes (ver abaixo). */
  }
  c = ler();
  if (!c) return indisponivel; // não havia cache e o doctor não gravou nada: nada a mostrar.
  if (c.em === emAntes) {
    // I1: o `em` não mudou — o doctor falhou (crash/timeout) sem regravar. G9: validação
    // indisponível nunca vale como "recalculado agora"; mantém o nível velho, rotulado como vencido.
    return { nivel: c.nivel ?? null, declarado: c.declarado ?? null, em: c.em, fonte: 'cache vencido (doctor falhou)' };
  }
  return { nivel: c.nivel ?? null, declarado: c.declarado ?? null, em: c.em, fonte: 'recalculado agora' };
}

/**
 * O ÚNICO critério de onboarding (GM-15 T23, REQ-HIG-1): `temOnboarding` da guarda (`gates/dist/guarda.js`) — `harness.config.json` em
 * `refs/remotes/origin/HEAD` OU na árvore local. O cartão (`coletar`), o `loop.mjs`, o `stop-loop.mjs`, o `painel.mjs` e a ponte do mod
 * o usam por este módulo, que só delega. Sem `dist/` (F5) o onboarding não é conferível: falha fechada (`false`), sem 2ª definição.
 */
// Import dinâmico: sem `dist/` (instalação quebrada, caso F5) o cartão ainda sai — como `sem onboarding` (falha fechada).
let guardaTemOnboarding = null;
try { guardaTemOnboarding = (await import('../dist/guarda.js')).temOnboarding; } catch { /* sem dist: falha fechada */ }
/** `raiz` já resolvida (como no cartão: `resolverRaiz(cwd)`). Nunca lança. */
export function temOnboarding(raiz) {
  try { return guardaTemOnboarding ? guardaTemOnboarding(raiz) === true : false; } catch { return false; }
}

// Import dinâmico: cópias parciais de `scripts/` (testes do stop-loop, instalação quebrada) sem `aviso-update.mjs` ainda geram o cartão, sem aviso.
let avaliarUpdate = null;
try { avaliarUpdate = (await import('./aviso-update.mjs')).avaliarUpdate; } catch { /* sem o módulo: sem aviso */ }

// Import dinâmico, como o de cima: cópia parcial de `scripts/` sem `loop-refs.mjs` ainda gera o cartão; a linha de refs diz "não conferido", nunca "presente".
// `refsDoLoop`: o módulo, ou `null` (ausente: ERR_MODULE_NOT_FOUND) ou `false` (existe e não carregou): os dois textos são distintos.
let refsDoLoop = null;
try { refsDoLoop = await import('./loop-refs.mjs'); } catch (e) { refsDoLoop = e?.code === 'ERR_MODULE_NOT_FOUND' ? null : false; }

// GM-34 T6 (REQ-REL-1): a batida do relógio (a hora da última volta de quem fala), lida por `lib/relogio-batida.mjs`, dono único do caminho. Import dinâmico, como os de cima:
// cópia sem a lib (ou sem o `dist/` que ela importa) gera o cartão igual, sem a linha.
let relogioBatida = null;
try { relogioBatida = await import('../lib/relogio-batida.mjs'); } catch { /* sem a lib: o cartão sai sem a linha do relógio */ }

/** A batida mais velha que isto vale como relógio parado (a volta é de 1 min). */
export const RELOGIO_PARADO_MS = 5 * 60_000;

/**
 * A linha do relógio de uma entrega: parado há mais de 5 min ⇒ 1 linha com a hora da última volta; recente ou nunca correu ⇒ `null`; batida ilegível ⇒ "não conferido".
 * Nunca lança: sem a lib (`lib` nula) ou com falha, `null`. Pura em relação ao relógio: `agoraMs` entra por parâmetro.
 */
export function linhaDoRelogio(raiz, entrega, agoraMs, lib = relogioBatida) {
  if (lib === null || typeof entrega !== 'string') return null;
  try {
    const b = lib.lerBatida(raiz, entrega);
    if (b.estado === 'ilegivel') return `GABARITO: relógio não conferido (a batida da entrega ${entrega} está ilegível)`;
    if (b.estado !== 'ok' || !(agoraMs - b.ms > RELOGIO_PARADO_MS)) return null;
    return `GABARITO: relógio do loop parado desde ${dataHoraLocal(b.ms)} (entrega ${entrega})`;
  } catch { return null; }
}

const REF_ORIGIN_HEAD = 'refs/remotes/origin/HEAD';
/** Os motivos de `lerConfigOrigin` que têm saída própria aqui; o teste `origin-um-motivo-por-caso` fixa o texto dos dois lados. */
const MOTIVO_SEM_ORIGEM = 'sem refs/remotes/origin/HEAD';
const PREFIXO_CONFIG_INVALIDA = 'harness.config.json de origin/HEAD inválido';
/** O motivo que `lerConfigOrigin` (lib/config.mjs) dá quando a ref existe e o arquivo não está nela; teste fixa o texto dos dois lados. */
export const MOTIVO_SEM_CONFIG_NA_ORIGEM = 'harness.config.json ausente em origin/HEAD';
/** Ref de origem presente e `harness.config.json` fora dela: outro defeito que o da ref ausente, e `refs preparar` não o repara. Mesmo texto no doctor (teste de igualdade). */
export const AVISO_SEM_CONFIG_NA_ORIGEM = `harness.config.json ausente em ${REF_ORIGIN_HEAD}: a autonomia, os permitidos e a Sombra ficam desligados em silêncio; leve o arquivo à branch padrão do remoto`;
/** A ref existe e o arquivo está nela, mas é JSON ilegível ou não é objeto: a config de origem não vale e o que depende dela fica desligado. Mesmo texto no doctor. */
export const AVISO_CONFIG_INVALIDA_NA_ORIGEM = `harness.config.json de ${REF_ORIGIN_HEAD} está ilegível ou não é um objeto JSON: a autonomia, os permitidos e a Sombra ficam desligados em silêncio; corrija o arquivo na branch padrão do remoto`;
/** Sem o remoto origin `refs preparar` sai rc 1 e o aviso voltaria a cada sessão: a linha diz que falta o remoto e o que fazer. Mesmo texto no doctor. */
export const avisoSemRemoto = (comando) => `${REF_ORIGIN_HEAD} ausente e o repositório não tem o remoto origin: a autonomia, os permitidos e a Sombra ficam desligados em silêncio; adicione o remoto (git remote add origin <url>) e rode: ${comando}`;
/** O git não leu (falhou, travou ou não existe): nunca "presente", nunca "ausente". Mesmos textos no doctor. */
export const NAO_CONFERIDO_GIT = 'não conferido: o git não leu as refs de origem';
export const NAO_CONFERIDO_SEM_FERRAMENTA = 'não conferido: ferramenta de refs ausente nesta cópia';
export const NAO_CONFERIDO_FERRAMENTA_FALHOU = 'não conferido: a ferramenta de refs não carregou';

/** O repositório tem o remoto `origin`? `true`/`false`, ou `null` se o git não respondeu (travou ou falhou). Sem GIT_DIR e afins herdados (como a leitura da ref), e com prazo curto. */
function temRemotoOrigin(raiz) {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE']) delete env[k];
  try {
    return execFileSync('git', ['remote'], { cwd: raiz, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).split('\n').includes('origin');
  } catch {
    return null;
  }
}

/**
 * GM-27 T6 (REQ-SEG-2): o texto da linha `Refs:` do cartão, ou `null` se está tudo no lugar. Uma leitura só, `lerConfigOrigin` (lib/config.mjs, fonte única), e uma saída
 * para cada motivo dela: ref ausente (com o remoto, ou sem ele), arquivo ausente na ref, config inválida na ref. Motivo que o git não leu, e qualquer motivo
 * desconhecido, é "não conferido": nunca "presente" nem calado.
 */
export function textoDeRefsOrigem(raiz) {
  // Sonda curta: só mede se o git responde (não interpreta a ref, que tem fonte única na lib). Git travado: "não conferido", sem chamar a leitura.
  const remoto = temRemotoOrigin(raiz);
  if (remoto === null) return NAO_CONFERIDO_GIT;
  const o = lerConfigOrigin(raiz);
  if (o.fonte === 'origin') return null;
  if (o.motivo === MOTIVO_SEM_ORIGEM) {
    if (refsDoLoop === null) return NAO_CONFERIDO_SEM_FERRAMENTA;
    if (refsDoLoop === false) return NAO_CONFERIDO_FERRAMENTA_FALHOU;
    const comando = refsDoLoop.comandoRefsPreparar();
    return remoto === false ? avisoSemRemoto(comando) : refsDoLoop.avisoSemOriginHead(comando);
  }
  if (o.motivo === MOTIVO_SEM_CONFIG_NA_ORIGEM) return AVISO_SEM_CONFIG_NA_ORIGEM;
  if (o.invalida === true && typeof o.motivo === 'string' && o.motivo.startsWith(PREFIXO_CONFIG_INVALIDA)) return AVISO_CONFIG_INVALIDA_NA_ORIGEM;
  return NAO_CONFERIDO_GIT;
}

/**
 * GM-34 T3 (REQ-TOK-1): 1 linha quando o modelo da sessão é de 1 milhão e falta uma das 2 chaves (`autoCompactWindow` no settings do projeto,
 * `contexto.max_tokens` em origin/HEAD), com a que falta e o comando; se um valor menor do projeto segura a janela, o git ignora um dos arquivos ou a escrita
 * seria recusada, a linha diz o motivo e o que resulta (`resultado.frase`), sem o comando. Cala: as 2 presentes (qualquer valor), modelo sem 1 milhão, modelo ausente ou que não é texto, CLAUDE_CODE_DISABLE_1M_CONTEXT.
 * Arquivo ou origin que não se lê ⇒ 'não conferida'. Nunca lança; o settings do usuário nunca é lido. → texto ou null.
 */
export function linhaDaJanela(raiz, modelo, env = process.env) {
  try {
    if (typeof modelo !== 'string' || !ehModeloDe1M(modelo)) return null;
    const desligada = env?.CLAUDE_CODE_DISABLE_1M_CONTEXT;
    if (typeof desligada === 'string' && desligada.trim() !== '' && !/^(0|false)$/i.test(desligada.trim())) return null;
    const origem = lerConfigOrigin(raiz);
    if (origem.invalida === true || origem.motivo === MOTIVO_ORIGIN_REFS_NAO_LIDAS || origem.motivo === MOTIVO_ORIGIN_CONFIG_NAO_LIDA) {
      return `GABARITO: janela de 1M não conferida (${origem.motivo ?? 'origin/HEAD ilegível'})`;
    }
    const contexto = origem.cfg?.contexto;
    const maxNaOrigem = contexto !== null && typeof contexto === 'object' && Object.hasOwn(contexto, 'max_tokens');
    // a mesma resposta que o comando usa (estadoDaJanela): o cartão só formata, e só manda rodar --atualizar quando nada bloqueia e o ensaio da escrita gravaria algo
    const e = estadoDaJanela(raiz, { maxEmVigor: maxNaOrigem ? contexto.max_tokens : undefined });
    if (!e.ok) return `GABARITO: janela de 1M não conferida (${e.erros[0].arquivo}: ${e.erros[0].motivo})`;
    if (e.janelaNoProjeto && maxNaOrigem) return null;
    if (e.bloqueio !== null) {
      const { tipo, motivo } = e.bloqueio;
      if (tipo === 'ilegivel' || tipo === 'config') return `GABARITO: janela de 1M não conferida (${motivo})`;
      if (tipo === 'seguradores') {
        const s = e.seguradores.map((x) => `${x.arquivo} (${x.chave} = ${JSON.stringify(x.valor)})`).join(' e ');
        return `GABARITO: janela de 1M presa por ${s}. ${e.resultado.frase} Trocar é com quem é dono do arquivo`;
      }
      return `GABARITO: janela de 1M ${tipo === 'ignorado' ? 'não chega a quem clona' : 'sem como gravar'}: ${motivo}. ${e.resultado.frase}`;
    }
    const maxLocal = e.config.max !== undefined;
    const faltam = [];
    if (!e.janelaNoProjeto) faltam.push(`autoCompactWindow em ${ARQUIVOS_JANELA.projeto}`);
    if (!maxNaOrigem && !maxLocal) faltam.push('contexto.max_tokens em harness.config.json');
    const depoisDoMerge = !maxNaOrigem && maxLocal ? 'contexto.max_tokens gravado aqui só vale depois do merge em origin/HEAD' : null;
    if (!e.gravaria.settings && !e.gravaria.max) return `GABARITO: janela de 1M: ${depoisDoMerge}`;
    return `GABARITO: janela de 1M sem ${faltam.join(' e ')}${depoisDoMerge ? `; ${depoisDoMerge}` : ''}; rode gabarito-instalar --atualizar`;
  } catch (err) {
    return `GABARITO: janela de 1M não conferida (${String(err?.message ?? err).split('\n')[0]})`;
  }
}

export function coletar(cwd, pluginRoot, opts = {}) {
  const agora = opts.agora ? Date.parse(opts.agora) : Date.now();
  const root = resolverRaiz(cwd);
  const raw = lerJson(join(root, 'harness.config.json'));
  // GM-24 REQ-UPD-3: o plugin atrás da release não depende do repo, então a conta vem antes do `return` sem onboarding. Nunca espera rede.
  let aviso = null;
  try {
    const r = avaliarUpdate === null ? { estado: 'nao-conferido' } : avaliarUpdate({ pluginRoot, cwd, agora, env: process.env, renovar: true, spawner: opts.spawner, installedPlugins: opts.installedPlugins, transcriptPath: opts.transcriptPath });
    if (r.estado === 'atras' && typeof r.comando === 'string') aviso = { emUso: r.emUso, ultima: r.ultima, comando: r.comando, ondeRodar: r.ondeRodar, configIncerta: r.configIncerta };
  } catch { aviso = null; }
  const base = { agora, root, semOnboarding: false, configInvalido: raw === undefined, aviso };
  if (!temOnboarding(root)) return { ...base, semOnboarding: true };
  // Onboarding só em origin/HEAD (ou config local ilegível): o cartão segue com os padrões, sem lançar.
  const cfg = raw && typeof raw === 'object' ? raw : {};

  const config = {
    fluxo: { ...DEFAULTS.fluxo, ...cfg.fluxo },
    versionamento: { ...DEFAULTS.versionamento, ...(cfg.versionamento ?? {}) },
    orquestracao: { ...DEFAULTS.orquestracao, ...(cfg.orquestracao ?? {}), modelo: { ...DEFAULTS.orquestracao.modelo, ...(cfg.orquestracao?.modelo ?? {}) } },
  };
  // O cartão diz quando está operando com defaults (mesma frase que capacidade.mjs põe no stderr).
  const orquestracaoAusente = !(cfg.orquestracao && typeof cfg.orquestracao === 'object');
  const idRe = new RegExp(config.fluxo.idPadrao);

  let branch;
  let sha;
  try {
    branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], root);
    sha = git(['rev-parse', '--short=7', 'HEAD'], root);
  } catch {
    branch = '(sem git)';
    sha = '-------';
  }
  const inf = entregaDaBranch(branch, root);

  const cacheLido = lerJson(join(root, '.harness', 'fluxo-cache.json'));
  const cache = cacheLido && typeof cacheLido === 'object' ? cacheLido : {};
  let epic = null;
  let iniciativa = null;
  let fonteVinculo = null;
  if (inf) {
    const c = cache[inf.pbi];
    if (c && c.epic) {
      epic = c.epic;
      iniciativa = c.iniciativa ?? config.fluxo.iniciativa?.id ?? null;
      fonteVinculo = `cache ${c.em ?? '?'}`;
    } else if (config.fluxo.ferramenta === 'arquivos') {
      const card = join(root, 'docs', 'fluxo', 'pbis', `${inf.pbi}.md`);
      if (existsSync(card)) {
        const fm = lerFrontmatter(readFileSync(card, 'utf8'));
        if (fm.epic) {
          epic = fm.epic;
          // Iniciativa: frontmatter do PBI (override, D4) → `iniciativa:` do Epic em docs/fluxo/epics/<epic>.md → config.
          let doEpic = null;
          const cardEpic = join(root, 'docs', 'fluxo', 'epics', `${fm.epic}.md`);
          if (existsSync(cardEpic)) doEpic = lerFrontmatter(readFileSync(cardEpic, 'utf8')).iniciativa || null;
          iniciativa = fm.iniciativa ?? doEpic ?? config.fluxo.iniciativa?.id ?? null;
          fonteVinculo = 'arquivo';
        }
      }
    }
    if (!epic) fonteVinculo = `(b) não resolvido — gabarito-instalar --vincular ${inf.pbi}`;
  }

  const lerLedgerDe = (pbi) => {
    const rel = join(config.fluxo.ledgerDir, `${pbi}.md`);
    const f = join(root, rel);
    return existsSync(f) ? { caminho: rel, ...lerLedger(readFileSync(f, 'utf8')) } : null;
  };
  const ledger = inf ? lerLedgerDe(inf.pbi) : null;

  const emVoo = Object.keys(cache).filter((k) => idRe.test(k));
  const envelhecidos = [];
  for (const pbi of emVoo) {
    const l = lerLedgerDe(pbi);
    const ref = l?.ultimaData ?? cache[pbi]?.em;
    const d = ref ? dias(agora, ref) : null;
    if (d !== null && d > Number(config.fluxo.envelhecimentoDias)) envelhecidos.push({ pbi, dias: Math.floor(d) });
  }

  const medidas = medir(process.env, root);
  const capacidade = calcularSlots(cfg.orquestracao?.paralelismo, medidas, process.env);
  const capacidadeOrigem = lerCapacidade(root).origem ?? null;
  const doctor = doctorEmCache(root, pluginRoot, agora);
  const instalada = lerJson(join(root, 'tools', 'gabarito-gates', 'package.json'))?.version ?? null;
  const plugin = lerJson(join(pluginRoot, '.claude-plugin', 'plugin.json'))?.version ?? null;
  const installed = opts.installedPlugins ?? process.env.GABARITO_INSTALLED_PLUGINS ?? join(dirConfigClaude(process.env, { transcriptPath: opts.transcriptPath }).dir, 'plugins', 'installed_plugins.json');

  return {
    ...base,
    config,
    orquestracaoAusente,
    refsOrigem: textoDeRefsOrigem(root),
    branch,
    sha,
    pbi: inf?.pbi ?? null,
    n: inf?.n ?? null,
    epic,
    iniciativa,
    fonteVinculo,
    epicEstado: ledger?.epicEstado ?? null,
    avisosLedger: ledger?.avisos ?? [],
    emVoo: emVoo.length,
    worktrees: contarWorktrees(root),
    capacidade,
    capacidadeOrigem,
    doctor,
    envelhecidos,
    ledger: ledger ? { caminho: ledger.caminho, linhaLerPrimeiro: ledger.linhaLerPrimeiro } : null,
    versoes: { instalada, plugin },
    superpowers: estadoSuperpowers(installed),
    avisoJanela: linhaDaJanela(root, opts.modelo, process.env),
  };
}

// ────────────────────────────────────────────────────────────── cartão

/** GM-23 T11: o fragmento da origem dos slots, fonte única do cartão e do `proxima` (`origem` = `lerCapacidade().origem`, `{ suite, em }`). */
export const textoOrigemCapacidade = (origem) => `calibrado com ${origem.suite} em ${origem.em}`;

/** ` neste projeto` / ` na pasta de config em uso` / os dois (GM-24 REQ-UPD-3). */
const ondeDoAviso = (a) => {
  const partes = [a.ondeRodar === 'projeto' ? 'neste projeto' : '', a.configIncerta ? 'na pasta de config em uso' : ''].filter(Boolean);
  return partes.length ? ` ${partes.join(', ')}` : '';
};
const textoAviso = (a) => `plugin ${a.emUso} atrás da ${a.ultima} — rode${ondeDoAviso(a)}: ${a.comando}`;

export function montarCartao(ctx) {
  if (!ctx || ctx.semOnboarding) return [LINHA_SEM_ONBOARDING];
  const L = [];
  L.push(`GABARITO · cartão de sessão · ${dataHoraLocal(ctx.agora)}`);

  const m = ctx.config.orquestracao.modelo;
  if (m.resolvidoEm) {
    const d = dias(ctx.agora, m.resolvidoEm);
    // data futura (> 1 d, folga de fuso) é validade forjada: vale como inválida, igual a texto e número
    const restantes = d === null || d < -1 ? null : Math.floor(Number(m.validadeDias ?? 90) - d);
    const estado = restantes !== null && restantes >= 0 ? `${restantes} d restantes` : 'VENCIDO — revalide com gabarito-instalar';
    L.push(`Modelo: ${m.politica} · alias ${m.alias || '?'} · resolvido ${m.resolvidoEm} (${estado})`);
  } else {
    L.push('Modelo: (b) não resolvido — gabarito-instalar (trocar orquestracao)');
  }

  L.push(`Branch: ${ctx.branch} @ ${ctx.sha}`);

  if (ctx.pbi) {
    const idx = ctx.n !== null && ctx.n !== undefined ? ` (worktree ${ctx.n})` : '';
    if (ctx.epic) {
      const estado = ctx.epicEstado ? ` · estado ${ctx.epicEstado.para}` : '';
      L.push(`PBI: ${ctx.pbi}${idx} · Epic: ${ctx.epic}${estado} · Iniciativa: ${ctx.iniciativa ?? '(b) não resolvida'} (fonte: ${ctx.fonteVinculo})`);
    } else {
      L.push(`PBI: ${ctx.pbi}${idx} · Epic: ${ctx.fonteVinculo}`);
    }
  } else {
    L.push('PBI: (b) não inferido — branch fora de branchPadrao/branchWorktree');
  }

  L.push(`Em voo: ${ctx.emVoo} PBI · worktrees vivos: ${ctx.worktrees ?? '?'} · slots: ${ctx.capacidade.slots} (${ctx.capacidade.motivo})${ctx.capacidadeOrigem ? ` · capacidade.json: ${textoOrigemCapacidade(ctx.capacidadeOrigem)}` : ''}`);

  const dr = ctx.doctor;
  L.push(dr.nivel === null || dr.nivel === undefined ? `Doctor: ${dr.fonte}` : `Doctor: nível ${dr.nivel} medido · declarado ${dr.declarado ?? '(não declarado)'} (${dr.fonte})`);

  const env = ctx.envelhecidos ?? [];
  L.push(env.length ? `Envelhecidos: ${env.slice(0, 8).map((e) => `${e.pbi} ${e.dias}d`).join(', ')}${env.length > 8 ? ` +${env.length - 8}` : ''}` : 'Envelhecidos: —');

  L.push(ctx.ledger ? `Ledger: ${ctx.ledger.caminho}${ctx.ledger.linhaLerPrimeiro ? ` — LER PRIMEIRO l.${ctx.ledger.linhaLerPrimeiro}` : ''}` : 'Ledger: sem ledger');

  const { instalada, plugin } = ctx.versoes;
  const segPlugin = ctx.aviso ? textoAviso(ctx.aviso) : `plugin ${plugin ?? '?'}`;
  L.push(`Harness: instalado ${instalada ?? '?'} · ${segPlugin}${instalada && plugin && instalada !== plugin ? ' · rode instalar.sh --atualizar' : ''}`);
  L.push(`Plugins: superpowers ${ctx.superpowers}`);
  if (typeof ctx.avisoJanela === 'string') L.push(ctx.avisoJanela);
  if (typeof ctx.avisoRelogio === 'string') L.push(ctx.avisoRelogio); // GM-34 T6: a batida do relógio da entrega (só no hook, que sabe se a entrega foi publicada)

  // Sem `orquestracao` na config o cartão não fica mudo: diz que está em defaults (mesma frase de capacidade.mjs).
  if (ctx.orquestracaoAusente) L.push('Config: defaults (orquestracao ausente) — gabarito-instalar (trocar orquestracao)');

  if (typeof ctx.refsOrigem === 'string') L.push(`Refs: ${ctx.refsOrigem}`);

  if (ctx.avisosLedger?.length) L.push(`Avisos: ${ctx.avisosLedger.slice(0, 3).join(' · ')}${ctx.avisosLedger.length > 3 ? ` +${ctx.avisosLedger.length - 3}` : ''}`);

  L.push('R21: despache, não implemente. Velocidade nunca compra concorrência.');
  return L.slice(0, MAX_LINHAS).map(limparLinha);
}

// ────────────────────────────────────────────────────────────── hook SessionStart (T7)

const ORIGENS = new Set(['startup', 'resume', 'clear', 'compact']);
/** Origens em que o loop pousado volta a ser lembrado: `compact` reinjeta contexto na mesma sessão, não é retomada. */
const ORIGENS_DE_RETOMADA = new Set(['startup', 'resume', 'clear']);

/** Lê o JSON de SessionStart; qualquer defeito (vazio, inválido, não-objeto) devolve entrada vazia. */
export function interpretarEntrada(texto) {
  try {
    const j = JSON.parse(texto);
    if (!j || typeof j !== 'object' || Array.isArray(j)) return { sessionId: null, origem: 'desconhecida', transcriptPath: null, modelo: null };
    return {
      sessionId: typeof j.session_id === 'string' ? j.session_id : null,
      origem: ORIGENS.has(j.source) ? j.source : 'desconhecida',
      transcriptPath: typeof j.transcript_path === 'string' ? j.transcript_path : null,
      modelo: typeof j.model === 'string' ? j.model : null,
    };
  } catch {
    return { sessionId: null, origem: 'desconhecida', transcriptPath: null, modelo: null };
  }
}

/** Corta em `max` unidades UTF-16 sem deixar substituto alto solto no fim. */
export const cortar = (texto, max) => {
  const t = texto.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(t) ? t.slice(0, -1) : t;
};

const MARCA_OMITIDAS = (n) => `... ${n} linha(s) do cartão omitida(s)`;
/** Bloqueio ou ação pendente: o corte só chega nestas depois de esgotar as informativas. */
const PENDENTE = /^Refs:|VENCIDO|\(b\) não|inválido|indisponível|sem onboarding|gabarito-instalar|\brode\b|^GABARITO: janela|^Avisos:|LER PRIMEIRO|BLOQUEAD|^Envelhecidos: (?!—)/;

/**
 * Cabe o cartão em `max` caracteres perdendo LINHAS INTEIRAS, nunca um pedaço de linha. Ordem de sacrifício:
 * linha que sozinha nunca caberia; depois as informativas, do fim para o início; depois as de bloqueio ou ação pendente
 * (mesma ordem); a 1ª linha é a última a sair. Quando algo sai, uma linha final diz quantas. Só se nem isso couber
 * (`max` minúsculo) corta caracteres — o limite vale mais que a linha.
 */
export function cortarCartao(linhas, max) {
  const junta = (ls, omitidas) => (omitidas ? [...ls, MARCA_OMITIDAS(omitidas)] : ls).join('\n');
  if (junta(linhas, 0).length <= max) return junta(linhas, 0);
  const manter = linhas.map(() => true);
  let omitidas = 0;
  const atual = () => junta(linhas.filter((_, i) => manter[i]), omitidas);
  const solta = (i) => {
    manter[i] = false;
    omitidas++;
  };
  const folga = MARCA_OMITIDAS(linhas.length).length + 1;
  linhas.forEach((l, i) => {
    if (l.length + folga > max) solta(i);
  });
  const idx = linhas.map((_, i) => i).filter((i) => manter[i]);
  const ordem = [
    ...idx.filter((i) => i > 0 && !PENDENTE.test(linhas[i])).reverse(),
    ...idx.filter((i) => i > 0 && PENDENTE.test(linhas[i])).reverse(),
    ...idx.filter((i) => i === 0),
  ];
  for (const i of ordem) {
    if (atual().length <= max) break;
    solta(i);
  }
  return cortar(atual(), max);
}

/** Último recurso sem `dist/diario.js` (canário indisponível): padrões de segredo comuns, para a redação nunca desligar (F5). */
const SEGREDO_FALLBACK = /ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|\bAKIA[A-Z0-9]{12,}|\bASIA[A-Z0-9]{12,}|-----BEGIN [A-Z ]*PRIVATE|\bsk-[A-Za-z0-9]{16,}|xox[bp]-[A-Za-z0-9-]{10,}|:\/\/[^/\s:]+:[^@\s]+@|Bearer\s+[A-Za-z0-9._-]{16,}|eyJ[\w-]{20,}\.eyJ[\w-]{20,}/;
const recusaFallback = (linha) => (SEGREDO_FALLBACK.test(linha) ? 'segredo' : null);

/** Linha com algo que o canário do diário recusaria: nunca sai em nenhuma das duas vias. */
const semSegredo = (linha, recusa) => (recusa(linha) === null ? linha : LINHA_REDIGIDA);

/** Corta linhas inteiras do fim até caber em `max` caracteres; marca o corte. Cabeçalho maior que `max` ⇒ ''. */
export function ajustarAoLimite(texto, max) {
  if (texto.length <= max) return texto;
  const marca = '... instantâneo truncado';
  const linhas = texto.split('\n');
  while (linhas.length > 1 && [...linhas, marca].join('\n').length > max) linhas.pop();
  const saida = [...linhas, marca].join('\n');
  return saida.length <= max ? saida : '';
}

/**
 * Contexto do SessionStart (REQ-APR-3, REQ-POU-3). Ordem no texto: retomada, cartão, instantâneo. Ordem de corte (inverte a da E4):
 * o cartão perde linhas inteiras primeiro (`cortarCartao`), depois o instantâneo perde linhas do fim (`ajustarAoLimite`); a retomada
 * nunca, salvo se ela sozinha passa do limite. Sem `cortar` final: a conta já sai ≤ `limite`, e cabendo tudo a saída é a da E4.
 */
export function montarContexto({ cartao, instantaneo, retomada }, limite = LIMITE_CONTEXTO) {
  const r = retomada ?? '';
  if (r.length > limite) return cortar(r, limite);
  const prefixo = r ? r.length + 1 : 0;
  const i = instantaneo ?? '';
  let c = cartao ?? '';
  let inst = i;
  const espacoCartao = limite - prefixo - (i ? i.length + 1 : 0);
  if (c && c.length > espacoCartao) c = espacoCartao > 0 ? cortarCartao(c.split('\n'), espacoCartao) : '';
  if (!c && i) {
    const sobra = limite - prefixo - 1;
    inst = sobra > 0 ? ajustarAoLimite(i, sobra) : '';
  }
  return [r, c, inst].filter((x) => x !== '').join('\n');
}

/**
 * `.harness/heartbeat.json` (gitignored): evidência LOCAL de que o hook rodou aqui (Q20). Escrita atômica
 * (tmp + rename; rename substitui um symlink sem segui-lo). Devolve '' se gravou, ou a mensagem do erro.
 */
function gravarMarcador(raiz, dados) {
  const alvo = join(raiz, '.harness', 'heartbeat.json');
  const tmp = join(raiz, '.harness', `heartbeat.${process.pid}.${Date.now()}.tmp`);
  try {
    mkdirSync(join(raiz, '.harness'), { recursive: true });
    writeFileSync(tmp, `${JSON.stringify(dados)}\n`, { flag: 'wx', mode: 0o644 });
    renameSync(tmp, alvo);
    return '';
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      /* tmp nem chegou a existir */
    }
    return String(e?.message ?? e).split('\n')[0];
  }
}

/** `events.*.jsonl` que não é arquivo regular (symlink, FIFO…): ler seguiria o link ou travaria (F3). */
function arquivosNaoRegulares(dir) {
  let nomes;
  try {
    nomes = readdirSync(dir);
  } catch {
    return [];
  }
  return nomes.filter((n) => /^events\..+\.jsonl$/.test(n)).filter((n) => {
    try {
      return !lstatSync(join(dir, n)).isFile();
    } catch {
      return false;
    }
  });
}

/** Os três caminhos do diário não podem ser symlink: o hook não escreve fora da árvore da entrega. */
function caminhosSemSymlink(raiz, dir) {
  for (const p of [join(raiz, '.harness'), join(raiz, '.harness', 'entregas'), dir]) {
    try {
      if (lstatSync(p).isSymbolicLink()) return false;
    } catch {
      /* ausente é normal: append cria */
    }
  }
  return true;
}

const PID_DA_RAIZ_RE = /^[1-9]\d{0,9}$/;
const APELIDO_DA_VAGA_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const MOTIVO_DA_RECUSA_RE = /^[a-z_]{1,40}$/;

/**
 * Saída da sessão de vaga que não é a dona: 1ª linha fixa, sem token, sem caminho, sem cartão e sem nada gravado. `motivo` é um código fixo de `vaga.ts`
 * (nunca texto do ambiente); fora da forma vira `desconhecido`.
 */
function saidaRecusada(motivo) {
  const ap = process.env.GABARITO_VAGA;
  const apelido = typeof ap === 'string' && APELIDO_DA_VAGA_RE.test(ap) ? ap : '?';
  const codigo = typeof motivo === 'string' && MOTIVO_DA_RECUSA_RE.test(motivo) ? motivo : 'desconhecido';
  // GM-35 T4: `processo_ilegivel` (o `ps` não deu o processo desta sessão, nem na repetição) não diz que a vaga tem dona: ninguém tomou nada
  const primeira = codigo === 'processo_ilegivel'
    ? `sessão recusada: não deu para ler o processo desta sessão; a vaga ${apelido} não foi tomada; encerre`
    : `sessão recusada: a vaga ${apelido} já tem dona; encerre`;
  return {
    saida: { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `${primeira}\nmotivo: ${codigo}. Não grave nada nesta sessão.` }, systemMessage: primeira },
    falhas: [],
  };
}

/**
 * Monta as duas vias do SessionStart e grava `sessao.inicio` + `guarda.heartbeat {fonte}`.
 * Pura em relação ao processo: devolve `{ saida, falhas }`; quem chama imprime e decide o exit (sempre 0).
 */
export async function montarSaidaHook({ cwd, pluginRoot, agora, entradaTexto }) {
  const falhas = [];
  const entrada = interpretarEntrada(entradaTexto);
  // GM-31 T5 (REQ-SES-1): sessão de vaga (com GABARITO_VAGA_TOKEN) toma ou renova a posse ANTES de qualquer leitura do repo. Recusada (cópia, filho com o token,
  // posse ou pasta de estado ilegível, sem `vaga.js`, sem o pid): só a recusa, nem `sessao.inicio` nem `guarda.heartbeat`. Sem token, é a regente que fez /clear
  // ou retomada: `renovarRegente` põe a conversa e o processo novos na reserva; falha nele nunca derruba o cartão.
  const pidRaiz = PID_DA_RAIZ_RE.test(process.env.GABARITO_PID_RAIZ ?? '') ? Number(process.env.GABARITO_PID_RAIZ) : null;
  const sessaoDeVaga = typeof process.env.GABARITO_VAGA_TOKEN === 'string' && process.env.GABARITO_VAGA_TOKEN.trim() !== '';
  let vaga = null;
  try {
    vaga = await import('../dist/vaga.js');
  } catch {
    /* sem o módulo: a regente não renova; sessão de vaga é recusada logo abaixo */
  }
  if (sessaoDeVaga) {
    let posse;
    try {
      posse = vaga === null
        ? { posse: 'recusada', motivo: 'vaga_indisponivel' }
        : vaga.tomarOuRenovarPosse({ env: process.env, sessao: entrada.sessionId, origem: entrada.origem, pid: pidRaiz });
    } catch {
      posse = { posse: 'recusada', motivo: 'posse_nao_gravada' };
    }
    if (posse.posse === 'recusada') return saidaRecusada(posse.motivo);
  } else if (vaga !== null) {
    const { renovarRegente } = vaga;
    try {
      renovarRegente({ env: process.env, sessao: entrada.sessionId, pid: pidRaiz });
    } catch {
      /* a reserva fica como estava; o cartão sai igual */
    }
  }
  let ctx;
  let linhas;
  try {
    ctx = coletar(cwd, pluginRoot, { agora, transcriptPath: entrada.transcriptPath, modelo: entrada.modelo });
    if (ctx.configInvalido) falhas.push('harness.config.json inválido — cartão mínimo');
    // GM-34 T6 (REQ-REL-1): entrega publicada não tem relógio; sem a regra de "publicada" (dist ausente) não se afirma nada, e a linha não sai
    if (ctx.semOnboarding !== true && typeof ctx.pbi === 'string') {
      try {
        const { entregaPublicada } = await import('../dist/guarda.js');
        if (!entregaPublicada(ctx.root, ctx.pbi, entrada.sessionId)) ctx.avisoRelogio = linhaDoRelogio(ctx.root, ctx.pbi, ctx.agora);
      } catch { /* sem a regra de publicada: sem a linha do relógio */ }
    }
    linhas = montarCartao(ctx);
  } catch (e) {
    falhas.push(`cartão indisponível: ${String(e?.message ?? e).split('\n')[0]}`);
    ctx = { erro: true, root: resolverRaiz(cwd), agora: agora ? Date.parse(agora) : Date.now() };
    linhas = [LINHA_INDISPONIVEL];
  }
  const raiz = ctx.root;
  // GM-14 T34 (FIEL-14 a): a sessão corrente do Claude Code, para a skill passar `--sessao <id>` ao `loop.mjs`. 1 linha, logo após o cabeçalho;
  // id fora da forma do diário (`[A-Za-z0-9._-]{1,128}`) não entra (nada do stdin vira linha de instrução sem filtro).
  // Sem onboarding o cartão é 1 linha (G9, hooks/test/sessao.test.mjs): a linha de sessão não entra, e sem onboarding a regra de pouso não usa a sessão.
  if (ctx.semOnboarding !== true && entrada.sessionId !== null && /^[A-Za-z0-9._-]{1,128}$/.test(entrada.sessionId)) linhas = [linhas[0], `sessão ${entrada.sessionId}`, ...linhas.slice(1)];

  // GM-24 REQ-UPD-3: sem onboarding o cartão é 1 linha (G9); o aviso longo demais para a mensagem entra como 2ª linha do contexto.
  const mensagemAviso = ctx.aviso ? `Plugin ${ctx.aviso.emUso} atrás da ${ctx.aviso.ultima} · rode${ondeDoAviso(ctx.aviso)}: ${ctx.aviso.comando}` : null;
  const avisoCabe = mensagemAviso !== null && limparLinha(mensagemAviso).length <= LIMITE_MENSAGEM_LINHA;
  if (ctx.semOnboarding === true && ctx.aviso && !avisoCabe) linhas = [...linhas, `GABARITO: ${textoAviso(ctx.aviso)}`];

  let diario = null;
  try {
    diario = await import('../dist/diario.js');
  } catch (e) {
    falhas.push(`diário indisponível: ${String(e?.message ?? e).split('\n')[0]}`);
  }
  const recusa = diario?.recusaCanario ?? recusaFallback;

  let branch = ctx.branch ?? null;
  if (branch === null) {
    try {
      branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], raiz);
    } catch {
      branch = '(sem git)';
    }
  }
  const pbi = ctx.pbi ?? entregaDaBranch(branch, raiz)?.pbi ?? null;

  let fonte = 'local';
  let divergente = false;
  try {
    const g = lerGuarda(process.env.CLAUDE_PROJECT_DIR || raiz);
    fonte = g.fonte === 'origin' ? 'origin' : 'local';
    divergente = g.divergente === true;
  } catch (e) {
    falhas.push(`config da guarda ilegível: ${String(e?.message ?? e).split('\n')[0]}`);
  }

  let instantaneo = '';
  let retomada = null;
  let diarioOk = false;
  if (diario && !ctx.semOnboarding && !ctx.erro) {
    // Sem onboarding (ou cartão indisponível) o hook não escreve nada: o instalador ainda não ignorou `.harness/` (F1, Q20).
    // GM-14 T48 (emenda 43): `sessao.inicio` e `guarda.heartbeat` de entrega PUBLICADA (regra única de `dist/guarda.js`) vão a `_sem-id`; a leitura do
    // instantâneo e da retomada segue na pasta da entrega. Módulo ausente ⇒ não afirma publicada (o diário da entrega, como antes).
    // GM-37 T13 (REQ-PAR-1): o diário que o cartão LÊ e onde grava o `sessao.inicio` é o da raiz principal (sem a pasta da entrega lá, o do checkout da sessão, como antes): de origem `clear` ele fecha o pouso sem mod.
    // O `guarda.heartbeat` e o marcador ficam na árvore da sessão, onde o doctor os confere. Módulo ou ponteiro que não se lê: o diário da sessão, dito em `falhas`.
    let raizDiario = raiz;
    let publicada = false;
    try {
      const guarda = await import('../dist/guarda.js');
      if (pbi !== null) {
        const rd = guarda.raizDoDiario(raiz, pbi);
        if (rd.ilegivel) falhas.push('diário da raiz principal não conferido: o ponteiro da worktree ou a pasta da entrega não se leu');
        else raizDiario = rd.raiz;
        publicada = guarda.entregaPublicada(raiz, pbi, entrada.sessionId);
      }
    } catch (e) {
      falhas.push(`publicada não conferida: ${String(e?.message ?? e).split('\n')[0]}`);
    }
    const dir = diario.dirEntrega(raizDiario, pbi);
    const dirGravacao = publicada ? diario.dirEntrega(raizDiario, null) : dir; // onde cai o `sessao.inicio`
    const dirHeartbeat = publicada ? diario.dirEntrega(raiz, null) : diario.dirEntrega(raiz, pbi); // onde caem o `guarda.heartbeat` e o marcador: a árvore da sessão
    if (!caminhosSemSymlink(raizDiario, dir) || !caminhosSemSymlink(raizDiario, dirGravacao) || !caminhosSemSymlink(raiz, dirHeartbeat)) {
      falhas.push('diário em caminho com symlink — nada lido nem gravado');
    } else {
      try {
        const naoRegular = arquivosNaoRegulares(dir);
        if (naoRegular.length > 0) throw new Error(`${naoRegular[0]} não é arquivo regular — diário não lido`);
        const eventos = diario.ler(dir);
        // Aprendizados D da árvore inteira (REQ-APR-3): módulo próprio, para que a falha dele não derrube o diário (Sombra P1-c).
        let aprendizados = [];
        let avisosAprendizados = [];
        try {
          const apr = await import('../dist/aprendizado.js');
          const arvore = diario.lerAprendizados(join(raizDiario, '.harness', 'entregas'));
          aprendizados = apr.paraDestino(apr.aprendizadosVigentes(arvore.porEntrega), 'instantaneo');
          avisosAprendizados = arvore.avisos;
        } catch {
          falhas.push('aprendizados indisponíveis');
        }
        if (eventos.length > 0 || aprendizados.length > 0 || avisosAprendizados.length > 0) {
          instantaneo = diario.projetar(eventos, { aprendizados, avisosAprendizados }).instantaneo.split('\n').map((l) => semSegredo(limparLinha(l), recusa)).join('\n');
        }
        // Pouso sem retomada (REQ-POU-3): decidido só sobre a leitura ESTRITA; ausente ≠ corrompido. O hook não grava `sessao.retomada`.
        if (pbi !== null && ORIGENS_DE_RETOMADA.has(entrada.origem) && existsSync(dir)) {
          const estrito = diario.lerEstrito(dir);
          if (!estrito.ok) falhas.push(`retomada não avaliada: ${estrito.motivo}`);
          else if (diario.pousoSemRetomada(estrito.eventos)) retomada = `Loop da entrega ${pbi} em pouso: rode loop.mjs proxima e siga.`;
        }
      } catch (e) {
        falhas.push(`leitura do diário falhou: ${String(e?.message ?? e).split('\n')[0]}`);
      }
      if (entrada.sessionId === null) {
        falhas.push('stdin sem session_id — sessao.inicio e heartbeat não gravados');
      } else {
        let autor = 'desconhecido';
        try {
          autor = git(['config', 'user.email'], raiz) || autor;
        } catch {
          /* sem user.email: o diário aceita "desconhecido" */
        }
        const ts = new Date(ctx.agora).toISOString();
        const base = { ts, autor, sessao: entrada.sessionId, agente: 'orquestrador' };
        const eventosNovos = [
          // GM-33 T30 (#99, REQ-MIU-1): sessão auxiliar = `GABARITO_SESSAO_AUXILIAR=1` (valor exato); sem a marca a linha é a de sempre. `-p` não entra: o SessionStart não o mostra (não medido).
          { pasta: dirGravacao, ev: { ...base, tipo: 'sessao.inicio', dados: { origem: entrada.origem, ...(process.env.GABARITO_SESSAO_AUXILIAR === '1' ? { auxiliar: true } : {}) } } },
          { pasta: dirHeartbeat, ev: { ...base, tipo: 'guarda.heartbeat', dados: { fonte, divergente } } },
        ];
        diarioOk = true;
        for (const { pasta, ev } of eventosNovos) {
          const r = diario.append(pasta, entrada.sessionId, ev);
          if (!r.ok || r.gravado === 'recusa') {
            diarioOk = false;
            falhas.push(`diário recusou ${ev.tipo}: ${r.erro ?? 'canário'}`);
            break;
          }
        }
        if (diarioOk) {
          const arquivo = relative(raiz, join(dirHeartbeat, `events.${entrada.sessionId}.jsonl`)).split('\\').join('/');
          const erro = gravarMarcador(raiz, { ts, sessao: entrada.sessionId, arquivo, autor, fonte, divergente });
          if (erro) {
            diarioOk = false;
            falhas.push(`marcador do heartbeat não gravado: ${erro}`);
          }
        }
      }
    }
  }

  const texto = montarContexto({
    cartao: linhas.map((l) => semSegredo(limparLinha(l), recusa)).join('\n'),
    instantaneo,
    retomada: retomada === null ? null : semSegredo(limparLinha(retomada), recusa),
  });

  const mensagem = [
    ctx.semOnboarding ? 'GABARITO · harness sem onboarding' : `GABARITO · ${branch}${pbi ? ` · ${pbi}` : ''}`,
    `Guarda: fonte ${fonte}${divergente ? ' · config local diverge da origin' : ''}${diarioOk || ctx.semOnboarding ? '' : ' · heartbeat não gravado'}`,
    mensagemAviso !== null
      ? (avisoCabe ? mensagemAviso : `Plugin ${ctx.aviso.emUso} atrás da ${ctx.aviso.ultima} · comando no cartão da sessão`)
      : ctx.capacidade ? `Modelo ${ctx.config.orquestracao.modelo.alias || '?'} · slots ${ctx.capacidade.slots}` : 'Cartão completo no contexto da sessão',
  ]
    .slice(0, LIMITE_MENSAGEM_LINHAS)
    .map((l) => cortar(semSegredo(limparLinha(l), recusa), LIMITE_MENSAGEM_LINHA))
    .join('\n');

  const saida = { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: texto }, systemMessage: mensagem };
  return { saida, falhas };
}

async function mainHook(argv) {
  const pluginRoot = arg(argv, 'plugin-root') ? resolve(arg(argv, 'plugin-root')) : resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  let entradaTexto = '';
  try {
    entradaTexto = readFileSync(0, 'utf8');
  } catch {
    /* sem stdin: entrada vazia, fail-open declarado abaixo */
  }
  const cwd = arg(argv, 'root') ? resolve(arg(argv, 'root')) : process.cwd();
  let resultado;
  try {
    resultado = await montarSaidaHook({ cwd, pluginRoot, agora: arg(argv, 'agora'), entradaTexto });
  } catch (e) {
    resultado = { saida: null, falhas: [`cartão indisponível: ${String(e?.message ?? e).split('\n')[0]}`] };
  }
  for (const f of resultado.falhas) console.error(`[ORQ-3] ${f} (fail-open declarado (G9))`);
  if (resultado.saida) process.stdout.write(`${JSON.stringify(resultado.saida)}\n`);
  process.exit(0); // sempre 0: falha no cartão nunca derruba a sessão
}

function main(argv) {
  const pluginRoot = arg(argv, 'plugin-root') ? resolve(arg(argv, 'plugin-root')) : resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  let ctx;
  let linhas;
  try {
    ctx = coletar(arg(argv, 'root') ? resolve(arg(argv, 'root')) : process.cwd(), pluginRoot, { agora: arg(argv, 'agora') });
    if (ctx.configInvalido) console.error('[ORQ-3] harness.config.json inválido — cartão mínimo (fail-open declarado (G9))');
    linhas = montarCartao(ctx);
  } catch (e) {
    console.error(`[ORQ-3] cartão indisponível: ${String(e?.message ?? e).split('\n')[0]} (fail-open declarado (G9))`);
    ctx = { erro: true };
    linhas = [LINHA_INDISPONIVEL];
  }
  if (argv.includes('--json')) process.stdout.write(`${JSON.stringify({ linhas, ctx }, null, 2)}\n`);
  else process.stdout.write(`${linhas.join('\n')}\n`);
  process.exit(0);
}

if (ehEntrypoint(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes('--hook')) await mainHook(argv);
  else main(argv);
}
