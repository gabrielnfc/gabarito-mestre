/**
 * GM-37 T2 (REQ-PAR-1): em que checkout está a entrega, onde fica o plano dela e onde está a worktree de uma task.
 * Só lê o git (`worktree list --porcelain`, `log`, `status`); não grava nada e não toca o diário.
 *
 * "Checkout da entrega" = checkout cuja branch carrega o id da entrega (`idDaBranch` com o `idPadraoDe` do repositório), sem contar
 * as branches de task (`wt/…`). O principal vale primeiro; senão o único secundário; secundário `prunable` (pasta apagada) não conta.
 *
 * Caminhos devolvidos: a raiz PRINCIPAL sai como veio em `raiz` se `raiz` é ela; se `raiz` é subpasta ou outro checkout, sai o caminho
 * do principal como o git o lista. Secundário sai como o git o lista (já com realpath).
 * A lista do git é lida 1 vez por processo e por raiz: quem cria ou remove worktree e vai perguntar de novo chama `esquecerWorktrees`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { idPadraoDe } from './config.mjs';
import { idDaBranch } from '../dist/trilha.js';
import { escolherPlanoJson } from '../dist/projeto.js';

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
const ehArquivo = (p) => { try { return lstatSync(p).isFile(); } catch { return false; } };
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
const padroes = new Map(); // realpath(raiz) → idPadrao (config de origin/HEAD, lida 1 vez como a lista)

function idPadraoCache(raiz) {
  const chave = real(raiz);
  let p = padroes.get(chave);
  if (p === undefined) { p = idPadraoDe(raiz); padroes.set(chave, p); }
  return p;
}

/** Esquece a lista lida (de uma raiz, ou de todas) para a próxima pergunta reler o git. */
export function esquecerWorktrees(raiz) {
  if (raiz === undefined) { cache.clear(); padroes.clear(); } else { cache.delete(real(raiz)); padroes.delete(real(raiz)); }
}

/** `{ ok:true, blocos, principal }` ou `{ ok:false, motivo }`; nunca lança; 1 `git worktree list` por processo e raiz. */
export function worktreesDe(raiz) {
  const chave = real(raiz);
  let lida = cache.get(chave);
  if (lida === undefined) {
    try {
      const saida = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: chave, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000 });
      const blocos = lerBlocos(saida);
      lida = blocos.length === 0 ? { ok: false, motivo: 'git worktree list sem worktree na saída' } : { ok: true, blocos };
    } catch (e) {
      lida = { ok: false, motivo: `git worktree list falhou (${String(e?.code ?? e?.message ?? e).slice(0, 80)})` };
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
    secundarios: lista.blocos.slice(1).filter((b) => !b.prunable && !b.bare && ok(b)),
  };
}

const rotulo = (b) => `${b.caminho} em ${b.branch}`;

function decidirCheckout(raiz, entrega) {
  const lista = worktreesDe(raiz);
  if (!lista.ok) return { caminho: raiz, motivo: 'sem_git', aviso: `${lista.motivo}: leio da raiz`, candidatos: [], principalBranch: null };
  const principal = raizPrincipal(raiz, lista.principal);
  const c = carregam(lista, entrega, idPadraoCache(principal));
  const base = { principalBranch: lista.principal.branch };
  if (c.principal) return { ...base, caminho: principal, motivo: 'principal', aviso: null, candidatos: [lista.principal] };
  if (c.secundarios.length === 1) return { ...base, caminho: c.secundarios[0].caminho, motivo: 'secundario', aviso: null, candidatos: c.secundarios };
  if (c.secundarios.length === 0) return { ...base, caminho: principal, motivo: 'nenhum', aviso: null, candidatos: [] };
  return {
    ...base,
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
      ? `nenhum checkout tem a branch da entrega ${entrega} (o principal está em ${principalBranch ?? 'HEAD solto'})`
      : (l.aviso ?? 'git indisponível');
  return { ok: false, motivo: l.motivo, caminho: l.caminho, candidatos: l.candidatos, principalBranch, detalhe };
}

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trim();
}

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
 * `motivo` repete o de `checkoutParaLer`, e 'raiz_tem_o_plano' / 'secundario_sem_plano' / 'mais_recente' / 'empate' quando o plano decidiu.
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
    const tRaiz = readFileSync(naRaiz, 'utf8');
    const tSec = readFileSync(noSec, 'utf8');
    if (tRaiz === tSec) return { dir: pastaEm(l.caminho), checkout: l.caminho, aviso: null, motivo: 'secundario' };
    const ents = [
      { caminho: principal, plano: parse(tRaiz), planoCommitMs: commitMs(principal, rel) },
      { caminho: l.caminho, plano: parse(tSec), planoCommitMs: commitMs(l.caminho, rel) },
    ];
    const escolhida = escolherPlanoJson(ents) ?? ents[0];
    const outra = escolhida === ents[0] ? ents[1] : ents[0];
    const datas = ents.map((e) => e.planoCommitMs);
    const decidiuPelaData = datas[0] !== null && datas[1] !== null && datas[0] !== datas[1];
    if (decidiuPelaData) return { dir: pastaEm(escolhida.caminho), checkout: escolhida.caminho, aviso: null, motivo: 'mais_recente' };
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

/**
 * A worktree de uma task. Nunca lança. Retorno `{ caminho, branch, antiga }` ou null.
 *  - o caminho novo `.harness/worktrees/<entrega>/<task>`, se registrado no git, com qualquer branch (HEAD solto: `branch` null);
 *  - senão o antigo `.harness/worktrees/<task>`, se registrado, SALVO se a branch dele é `wt/<outra>-<task>` (task de outra entrega);
 *  - registro prunable (pasta apagada à mão) ou pasta sem registro no git: nulo. O registro vem de `git worktree list`, nunca do nome em `.git/worktrees`.
 * Quem chama diz a causa de HEAD solto e de outra branch (`head_solto`, `head_divergente`).
 */
export function acharWorktree(raiz, entrega, task) {
  try {
    const lista = worktreesDe(raiz);
    if (!lista.ok) return null;
    const principal = raizPrincipal(raiz, lista.principal);
    const registrada = (caminho) => {
      if (!existsSync(caminho)) return null;
      const r = real(caminho);
      const achado = lista.blocos.slice(1).find((b) => b.caminho === r && !b.prunable && !b.bare);
      return achado ?? null;
    };
    const novo = join(principal, '.harness', 'worktrees', entrega, task);
    const bn = registrada(novo);
    if (bn !== null) return { caminho: novo, branch: bn.branch, antiga: false };
    const antigo = join(principal, '.harness', 'worktrees', task);
    const ba = registrada(antigo);
    if (ba === null) return null;
    const deOutra = ba.branch !== null && ba.branch.startsWith('wt/') && ba.branch.endsWith(`-${task}`) && ba.branch !== `wt/${entrega}-${task}`;
    return deOutra ? null : { caminho: antigo, branch: ba.branch, antiga: true };
  } catch { return null; }
}
