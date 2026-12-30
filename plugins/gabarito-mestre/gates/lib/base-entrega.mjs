/**
 * GM-37 T2 (REQ-PAR-1): em que checkout está a entrega, onde fica o plano dela e onde está a worktree de uma task.
 * Só lê o git (`worktree list --porcelain`, `log`, `status`); não grava nada e não toca o diário.
 *
 * "Checkout da entrega" = checkout cuja branch carrega o id da entrega (`idDaBranch` com o `fluxo.idPadrao` do config de origin/HEAD), sem contar
 * as branches de task (`wt/…`). O principal vale primeiro; senão o único secundário; secundário `prunable` (pasta apagada) não conta.
 *
 * Caminhos devolvidos: a raiz PRINCIPAL sai como veio em `raiz` se `raiz` é ela; se `raiz` é subpasta ou outro checkout, sai o caminho
 * do principal como o git o lista. Secundário sai como o git o lista (já com realpath).
 * A lista do git é lida 1 vez por processo e por raiz (só leitura que deu certo fica guardada; falha do git nunca). Ela fica velha para tudo que muda
 * o git depois da leitura: criar ou remover worktree, trocar de branch, rebase, e qualquer mudança feita por OUTRO processo. Processo longo (integrar com gate,
 * relógio) chama `esquecerWorktrees` antes de decidir uma escrita depois de uma espera.
 * Todo git deste módulo roda sem as variáveis que redirecionam o repositório (GIT_DIR e afins) e com GIT_OPTIONAL_LOCKS=0 (o `status` não regrava o índice).
 * Guardados no módulo: a lista (`cache`) e o `idPadrao` (`padroes`), por raiz; ambos só guardam leitura que o git fez. Falha do git na leitura do config de
 * origin/HEAD (`MOTIVO_ORIGIN_*_NAO_LID*` de `lerConfigOrigin`) não é guardada: `checkoutParaLer` sai 'sem_git' com o motivo no `aviso`; config ausente ou inválido vale o padrão e fica guardado.
 * Custo no pior caso, com o git travado: o prazo (5 s, `definirPrazoGit` de lib/prazo-git.mjs) por chamada: 1 `worktree list` (mais as da leitura do config de
 * origin/HEAD, com o mesmo prazo), e em `dirDoPlano` 1 `log` e 1 `status` por plano.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { lstatSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { esquecerConfigOrigin, lerConfigOrigin, MOTIVO_ORIGIN_REFS_NAO_LIDAS, MOTIVO_ORIGIN_CONFIG_NAO_LIDA } from './config.mjs';
import { PADROES } from './git.mjs';
import { comPrazoGit, PRAZO_GIT } from './prazo-git.mjs';
import { idDaBranch } from '../dist/trilha.js';
import { escolherPlanoJson } from '../dist/projeto.js';

const GIT_ENV_REDIRECIONA = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_NAMESPACE'];
export { definirPrazoGit, PRAZO_GIT_PADRAO_MS } from './prazo-git.mjs';
/**
 * `git <args>` em `cwd`: ambiente sem redirecionamento, sem lock opcional, com prazo; lança em erro, ausência ou estouro do prazo.
 * O estouro sai com o `code` `ETIMEDOUT`: é o que os avisos deste módulo mostram, e o que `causaDoGit` (loop-mutacoes.mjs) procura neles.
 */
function gitLimpo(cwd, args) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  for (const k of GIT_ENV_REDIRECIONA) delete env[k];
  try {
    return comPrazoGit((prazo) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...prazo }));
  } catch (e) {
    if (e?.code === PRAZO_GIT) e.code = 'ETIMEDOUT';
    throw e;
  }
}

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
const ehArquivo = (p) => { try { return statSync(p).isFile(); } catch { return false; } };
const relPlano = (entrega) => join('.harness', 'entregas', entrega, 'plano.json');

/** Blocos de `git worktree list --porcelain`; o 1º é sempre o principal. */
export function lerBlocos(saida) {
  const out = [];
  for (const bloco of String(saida).split(/\n\s*\n/)) {
    const linhas = bloco.split('\n').map((l) => l.trim());
    const wt = linhas.find((l) => l.startsWith('worktree '));
    if (wt === undefined) continue;
    const br = linhas.find((l) => l.startsWith('branch '));
    out.push({
      caminho: real(wt.slice('worktree '.length)),
      branch: br === undefined ? null : br.slice('branch '.length).replace(/^refs\/heads\//, ''),
      prunable: linhas.some((l) => l === 'prunable' || l.startsWith('prunable ')),
      bare: linhas.includes('bare'),
    });
  }
  return out;
}

const cache = new Map(); // realpath(raiz) → { ok, blocos } | { ok:false, motivo }
const padroes = new Map(); // realpath(raiz) → idPadrao (só leitura que o git fez: config presente, ausente ou inválido; falha do git nunca)

/** `fluxo.idPadrao` de um config já lido: ausente, não texto, vazio, longo (> 200) ou regex inválida ⇒ o padrão (mesma regra de `idPadraoDe`, que relê o git e por isso não serve aqui). */
function idPadraoDoConfig(cfg) {
  const v = cfg?.fluxo?.idPadrao;
  if (typeof v !== 'string' || v.length === 0 || v.length > 200) return PADROES.idPadrao;
  try { new RegExp(v); } catch { return PADROES.idPadrao; }
  return v;
}

/** `{ ok:true, id }` ou `{ ok:false, motivo }` (o git não leu as refs ou o arquivo); valor e motivo vêm da MESMA leitura; só `ok` fica guardado. */
function idPadraoCache(raiz) {
  const chave = real(raiz);
  const guardado = padroes.get(chave);
  if (guardado !== undefined) return { ok: true, id: guardado };
  const o = lerConfigOrigin(raiz);
  if (o.motivo === MOTIVO_ORIGIN_REFS_NAO_LIDAS || o.motivo === MOTIVO_ORIGIN_CONFIG_NAO_LIDA) return { ok: false, motivo: o.motivo };
  const id = idPadraoDoConfig(o.cfg);
  padroes.set(chave, id);
  return { ok: true, id };
}

/** Esquece a lista e o config de origin/HEAD lidos (de uma raiz, ou de todas) para a próxima pergunta reler o git. */
export function esquecerWorktrees(raiz) {
  esquecerConfigOrigin(raiz);
  if (raiz === undefined) { cache.clear(); padroes.clear(); } else { cache.delete(real(raiz)); padroes.delete(real(raiz)); }
}

/** `{ ok:true, blocos, principal }` ou `{ ok:false, motivo }`; nunca lança; 1 `git worktree list` BEM-SUCEDIDO por processo e raiz (falha não fica guardada). */
export function worktreesDe(raiz) {
  const chave = real(raiz);
  let lida = cache.get(chave);
  if (lida === undefined) {
    try {
      const blocos = lerBlocos(gitLimpo(chave, ['worktree', 'list', '--porcelain']));
      if (blocos.length === 0) return { ok: false, motivo: 'git worktree list sem worktree na saída' };
      lida = { ok: true, blocos };
    } catch (e) {
      return { ok: false, motivo: `git worktree list falhou (${String(e?.code ?? e?.message ?? e).slice(0, 80)})` };
    }
    cache.set(chave, lida);
  }
  return lida.ok ? { ok: true, blocos: lida.blocos, principal: lida.blocos[0] } : lida;
}

/** A raiz principal a devolver: `raiz` como veio, se ela é o principal; senão o caminho que o git lista. */
const raizPrincipal = (raiz, principal) => (real(raiz) === principal.caminho ? raiz : principal.caminho);

function carregam(lista, entrega, idPadrao) {
  const ok = (b) => b.branch !== null && !b.branch.startsWith('wt/') && idDaBranch(b.branch, idPadrao) === entrega;
  return {
    principal: ok(lista.principal),
    secundarios: lista.blocos.slice(1).filter((b) => !b.prunable && !b.bare && existsSync(b.caminho) && ok(b)),
  };
}

const rotulo = (b) => `${b.caminho} em ${b.branch}`;

function decidirCheckout(raiz, entrega) {
  const lista = worktreesDe(raiz);
  if (!lista.ok) return { caminho: raiz, motivo: 'sem_git', aviso: `${lista.motivo}: leio da raiz`, candidatos: [], principalBranch: null };
  const principal = raizPrincipal(raiz, lista.principal);
  const padrao = idPadraoCache(principal);
  if (!padrao.ok) return { caminho: raiz, motivo: 'sem_git', aviso: `${padrao.motivo}: leio da raiz`, candidatos: [] };
  const c = carregam(lista, entrega, padrao.id);
  if (c.principal) return { caminho: principal, motivo: 'principal', aviso: null, candidatos: [lista.principal] };
  if (c.secundarios.length === 1) return { caminho: c.secundarios[0].caminho, motivo: 'secundario', aviso: null, candidatos: c.secundarios };
  if (c.secundarios.length === 0) return { caminho: principal, motivo: 'nenhum', aviso: null, candidatos: [] };
  return {
    caminho: principal,
    motivo: 'varios',
    aviso: `a entrega ${entrega} está em ${c.secundarios.length} checkouts (${c.secundarios.map(rotulo).join('; ')}): leio da raiz principal; deixe a branch dela em um só`,
    candidatos: c.secundarios,
  };
}

/**
 * Onde LER a entrega. Nunca lança.
 * Retorno `{ caminho, motivo, aviso, candidatos }`:
 *  - `motivo` 'principal' (o principal carrega, mesmo com outro checkout dela) ⇒ `caminho` = raiz principal, `aviso` null;
 *  - 'secundario' (só 1 secundário carrega) ⇒ `caminho` = ele, `aviso` null;
 *  - 'nenhum' (mesclada, branch apagada, principal em outra branch) ⇒ raiz principal, `aviso` null;
 *  - 'varios' (2 ou mais secundários, o principal não) ⇒ raiz principal, `aviso` com a lista;
 *  - 'sem_git' (o git falhou ou `raiz` não é repositório) ⇒ `raiz` como veio, `aviso` com o motivo.
 * `candidatos`: blocos `{ caminho, branch }` que carregam a entrega (secundários; o principal no 1º motivo).
 */
export function checkoutParaLer(raiz, entrega) {
  try {
    const { caminho, motivo, aviso, candidatos } = decidirCheckout(raiz, entrega);
    return { caminho, motivo, aviso, candidatos: candidatos.map((b) => ({ caminho: b.caminho, branch: b.branch })) };
  } catch (e) {
    return { caminho: raiz, motivo: 'sem_git', aviso: `leitura do checkout da entrega falhou (${String(e?.message ?? e).slice(0, 80)}): leio da raiz`, candidatos: [] };
  }
}

/** `; em HEAD solto …` com os secundários vivos em HEAD solto que NÃO são worktree de task (`<principal>/.harness/worktrees`); '' se não há nenhum ou o git falhou. */
function soltos(raiz) {
  try {
    const l = worktreesDe(raiz);
    if (!l.ok) return '';
    const dasTasks = join(l.principal.caminho, '.harness', 'worktrees') + sep;
    const s = l.blocos.slice(1).filter((b) => b.branch === null && !b.prunable && !b.bare && existsSync(b.caminho) && !b.caminho.startsWith(dasTasks));
    return s.length === 0 ? '' : `; em HEAD solto (rebase parado?): ${s.map((b) => b.caminho).join('; ')}`;
  } catch { return ''; }
}

/**
 * Onde ESCREVER (só `abrir` e `integrar`). Nunca lança.
 *  - `{ ok:true, caminho, motivo }`: o principal, ou o único secundário (`motivo` 'principal' | 'secundario');
 *  - `{ ok:false, motivo, caminho, candidatos, principalBranch, detalhe }`: `motivo` 'nenhum' ou 'varios' (o código de recusa de hoje é de quem chama);
 *    `caminho` = raiz principal; `principalBranch` = branch do principal, `null` em HEAD solto (é o `principal_sem_branch` de hoje);
 *    `detalhe` = frase com a lista ou o estado, para a mensagem da recusa; `motivo` 'sem_git' também recusa (git ausente).
 */
export function checkoutParaEscrever(raiz, entrega) {
  const l = checkoutParaLer(raiz, entrega);
  let principalBranch = null;
  try { principalBranch = worktreesDe(raiz).principal?.branch ?? null; } catch { /* sem git */ }
  if (l.motivo === 'principal' || l.motivo === 'secundario') return { ok: true, caminho: l.caminho, motivo: l.motivo };
  const lista = l.candidatos.map(rotulo).join('; ');
  const detalhe = l.motivo === 'varios'
    ? `a entrega ${entrega} está em ${l.candidatos.length} checkouts (${lista}); deixe a branch dela em um só`
    : l.motivo === 'nenhum'
      ? `nenhum checkout tem a branch da entrega ${entrega} (o principal está em ${principalBranch ?? 'HEAD solto'}${soltos(raiz)})`
      : (l.aviso ?? 'git indisponível');
  return { ok: false, motivo: l.motivo, caminho: l.caminho, candidatos: l.candidatos, principalBranch, detalhe };
}

/**
 * A prova, no próprio checkout e na hora, de que dá para gravar nele: a lista de worktrees diz onde a branch DEVIA estar (pasta sem `.git`, recriada, trocada
 * à mão, ou branch mudada depois da leitura, passam por ela). Quem grava chama isto imediatamente antes. Nunca lança; não usa a lista guardada.
 * `{ ok:true, branch }` só quando o topo do git em `caminho` é a própria pasta (a mesma no disco: link e caixa não contam) e a branch do HEAD é a certa:
 *  - sem `branch`: uma que carrega `entrega` (fora de `wt/`), com o `idPadrao` de `raiz` (o checkout principal);
 *  - com `branch`: a que o chamador leu ao decidir; `null` = HEAD solto.
 * Senão `{ ok:false, motivo, causa }`: 'sem_ponto_git', 'topo_diferente', 'head_solto', 'outra_branch' ou 'sem_git' (o git falhou, estourou o prazo ou não se
 * leu o `.git`: NÃO se sabe, e não é prova de checkout ausente).
 */
export function provarCheckout(caminho, entrega, { raiz = caminho, branch } = {}) {
  const nao = (motivo, causa) => ({ ok: false, motivo, causa });
  let ref = null;
  try {
    try { lstatSync(join(caminho, '.git')); } catch (e) { // outro erro: o git, logo abaixo, também não lê
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return nao('sem_ponto_git', `a pasta ${caminho} está sem o .git dela`);
    }
    const topo = gitLimpo(caminho, ['rev-parse', '--show-toplevel']).replace(/\r?\n$/, '');
    const [a, b] = [topo, caminho].map((p) => statSync(p, { bigint: true }));
    if (a.dev !== b.dev || a.ino !== b.ino) return nao('topo_diferente', `o git em ${caminho} responde por outra pasta (${topo})`);
    try { ref = gitLimpo(caminho, ['symbolic-ref', '-q', 'HEAD']).trim(); } catch (e) { if (e.status !== 1) throw e; } // 1 = HEAD solto
  } catch (e) {
    return nao('sem_git', `a prova do checkout ${caminho} falhou: ${String(e?.stderr || e?.code || e?.message || e).trim().slice(0, 200)}`);
  }
  const atual = ref === null ? null : ref.replace(/^refs\/heads\//, '');
  let certa = atual === branch;
  if (branch === undefined && atual !== null) {
    const padrao = idPadraoCache(raiz);
    if (!padrao.ok) return nao('sem_git', padrao.motivo);
    certa = !atual.startsWith('wt/') && idDaBranch(atual, padrao.id) === entrega;
  }
  if (certa) return { ok: true, branch: atual };
  const queria = branch === undefined ? `não numa branch da ${entrega}` : `não mais em ${branch ?? 'HEAD solto'}`;
  return nao(atual === null ? 'head_solto' : 'outra_branch', `o checkout ${caminho} está em ${atual ?? 'HEAD solto'}, ${queria}`);
}

const git = (cwd, args) => gitLimpo(cwd, args).trim();

/** Data (ms) do último commit que tocou o arquivo; sem commit, sem git ou saída estranha ⇒ null. */
function commitMs(cwd, rel) {
  try {
    const s = git(cwd, ['log', '-1', '--format=%ct', '--', rel]);
    return /^\d{1,12}$/.test(s) ? Number(s) * 1000 : null;
  } catch { return null; }
}

function parse(texto) { try { return { ok: true, bruto: JSON.parse(texto) }; } catch { return { ok: false, motivo: 'ilegível' }; } }

/**
 * A pasta da entrega de onde ler o plano. Nunca lança. Retorno `{ dir, checkout, aviso, motivo }`:
 * `checkout` = o de `checkoutParaLer` (ou a raiz, se o plano só existe nela), `dir` = `<checkout>/.harness/entregas/<entrega>`.
 *  - checkout é o principal ⇒ a pasta dele; sem plano.json no secundário ⇒ a da raiz principal, sem aviso (a #112);
 *  - plano.json nos dois com bytes diferentes ⇒ vale `escolherPlanoJson` do painel (commit mais recente; empate ou sem data ⇒ a raiz);
 *    no empate o `aviso` diz qual foi lido e o que o outro tem; bytes iguais ⇒ o do secundário;
 *  - 2 ou mais secundários ⇒ a raiz, com o aviso de `checkoutParaLer`.
 * `motivo` repete o de `checkoutParaLer`, e 'plano_ilegivel' (um dos dois plano.json existe e não abriu: raiz principal, `aviso` com o caminho inteiro),
 * 'raiz_tem_o_plano' / 'secundario_sem_plano' / 'mais_recente' / 'empate' quando o plano decidiu.
 */
export function dirDoPlano(raiz, entrega) {
  try {
    const l = checkoutParaLer(raiz, entrega);
    const pastaEm = (c) => join(c, '.harness', 'entregas', entrega);
    if (l.motivo !== 'secundario') return { dir: pastaEm(l.caminho), checkout: l.caminho, aviso: l.aviso, motivo: l.motivo };
    const principal = raizPrincipal(raiz, worktreesDe(raiz).principal);
    const rel = relPlano(entrega);
    const noSec = join(l.caminho, rel);
    const naRaiz = join(principal, rel);
    if (!ehArquivo(noSec)) return { dir: pastaEm(principal), checkout: principal, aviso: null, motivo: 'secundario_sem_plano' };
    if (!ehArquivo(naRaiz)) return { dir: pastaEm(l.caminho), checkout: l.caminho, aviso: null, motivo: 'secundario' };
    let tRaiz;
    let tSec;
    let lendo = naRaiz;
    try { tRaiz = readFileSync(naRaiz, 'utf8'); lendo = noSec; tSec = readFileSync(noSec, 'utf8'); } catch (e) {
      return { dir: pastaEm(principal), checkout: principal, aviso: `plano.json ilegível em ${lendo} (${String(e?.code ?? e?.message ?? e)}): leio da raiz principal`, motivo: 'plano_ilegivel' };
    }
    if (tRaiz === tSec) return { dir: pastaEm(l.caminho), checkout: l.caminho, aviso: null, motivo: 'secundario' };
    const ents = [
      { caminho: principal, plano: parse(tRaiz), planoCommitMs: commitMs(principal, rel) },
      { caminho: l.caminho, plano: parse(tSec), planoCommitMs: commitMs(l.caminho, rel) },
    ];
    const escolhida = escolherPlanoJson(ents) ?? ents[0];
    const datas = ents.map((e) => e.planoCommitMs);
    const decidiuPelaData = datas[0] !== null && datas[1] !== null && datas[0] !== datas[1];
    if (decidiuPelaData) return { dir: pastaEm(escolhida.caminho), checkout: escolhida.caminho, aviso: null, motivo: 'mais_recente' };
    // empate ou sem data: `escolherPlanoJson` devolve o da raiz (ents[0]); o outro é o do secundário
    const outra = ents[1];
    let sujo = false;
    try { sujo = git(outra.caminho, ['status', '--porcelain', '--', rel]) !== ''; } catch { /* sem git */ }
    const causa = sujo ? 'tem mudança sem commit' : 'tem a mesma data de commit (ou nenhuma)';
    return {
      dir: pastaEm(escolhida.caminho),
      checkout: escolhida.caminho,
      aviso: `plano lido: o de ${escolhida.caminho}; o plano.json de ${outra.caminho} difere e ${causa}`,
      motivo: 'empate',
    };
  } catch (e) {
    return { dir: join(raiz, '.harness', 'entregas', entrega), checkout: raiz, aviso: `leitura do plano da entrega falhou (${String(e?.message ?? e).slice(0, 80)}): leio da raiz`, motivo: 'sem_git' };
  }
}

/** Onde a worktree NOVA de uma task fica (`<principal>/.harness/worktrees/<entrega>/<task>`), exista ou não. Nunca lança; sem git, parte de `raiz`. */
export function caminhoDaWorktree(raiz, entrega, task) {
  let principal = raiz;
  try { const l = worktreesDe(raiz); if (l.ok) principal = raizPrincipal(raiz, l.principal); } catch { /* sem git: a raiz */ }
  return join(principal, '.harness', 'worktrees', entrega, task);
}

/**
 * A worktree de uma task. Nunca lança. Retorno `{ estado, caminho, branch, antiga, causa }`:
 *  - `estado` 'achada': `caminho`/`branch`/`antiga` preenchidos (HEAD solto: `branch` null), `causa` null;
 *  - `estado` 'ausente': o git respondeu e não há worktree dela; `caminho`/`branch` null, `antiga` false, `causa` null;
 *  - `estado` 'git_falhou': o git faltou, falhou ou estourou o prazo; NÃO se sabe; `causa` diz por quê, o resto como em 'ausente'. A falha não fica guardada.
 * Achada = o caminho novo `.harness/worktrees/<entrega>/<task>`, se registrado no git, com qualquer branch;
 * senão o antigo `.harness/worktrees/<task>`, se registrado, SALVO se a branch dele é `wt/<outra>-<task>` (task de outra entrega);
 * registro prunable (pasta apagada à mão), travado ou não, ou pasta sem registro no git: 'ausente'. O registro vem de `git worktree list`, nunca do nome em `.git/worktrees`.
 * Quem chama diz a causa de HEAD solto e de outra branch (`head_solto`, `head_divergente`).
 */
export function acharWorktree(raiz, entrega, task) {
  const sem = (estado, causa) => ({ estado, caminho: null, branch: null, antiga: false, causa });
  try {
    const lista = worktreesDe(raiz);
    if (!lista.ok) return sem('git_falhou', lista.motivo);
    const principal = raizPrincipal(raiz, lista.principal);
    const registrada = (caminho) => {
      if (!existsSync(caminho)) return null;
      const r = real(caminho);
      const achado = lista.blocos.slice(1).find((b) => b.caminho === r && !b.prunable && !b.bare);
      return achado ?? null;
    };
    const novo = join(principal, '.harness', 'worktrees', entrega, task);
    const bn = registrada(novo);
    if (bn !== null) return { estado: 'achada', caminho: novo, branch: bn.branch, antiga: false, causa: null };
    const antigo = join(principal, '.harness', 'worktrees', task);
    const ba = registrada(antigo);
    if (ba === null) return sem('ausente', null);
    const deOutra = ba.branch !== null && ba.branch.startsWith('wt/') && ba.branch.endsWith(`-${task}`) && ba.branch !== `wt/${entrega}-${task}`;
    return deOutra ? sem('ausente', null) : { estado: 'achada', caminho: antigo, branch: ba.branch, antiga: true, causa: null };
  } catch (e) { return sem('git_falhou', `leitura da worktree falhou (${String(e?.message ?? e).slice(0, 80)})`); }
}
