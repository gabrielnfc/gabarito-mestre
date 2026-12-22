/**
 * GM-32 T14 (REQ-GAT-1, REQ-GAT-3, REQ-GAT-4): o que o `integrar` do `loop.mjs` confere ANTES de mexer na branch da task.
 * (a) mutação de banco sem restauro que nasce com a task; (b) arquivo de mutações que divergiu da base; (c) merge dentro da task: linha principal, escopo e comparação
 * com o merge automático. Este módulo não importa o `loop.mjs`: as dependências (`git`, `Falha`, `ambienteGit`) chegam injetadas. Toda recusa daqui sai ANTES do rebase, do gate e do merge.
 */
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { dentroDoEscopo, problemasDeMutacoes } from './plano-executavel.mjs';

/** O `integrar` não sabe o que o `abrir` não viu: o JSON de mutações que nasce com a task é conferido pela lista lida do commit revisado. Só `mutacao_sem_restauro` recusa aqui. */
export function conferirBanco({ raiz, t, dentro, cfg, lista, Falha }) {
  if (lista === undefined) return;
  const sem = problemasDeMutacoes(raiz, t, dentro, { cfg, lista }).filter((p) => p.codigo === 'mutacao_sem_restauro');
  if (sem.length === 0) return;
  throw new Falha('mutacao_sem_restauro', `mutação em arquivo de banco sem restauro no commit revisado de ${t.id}: ${sem.map((p) => p.motivo).join(' | ')}; nada foi integrado e o gate não rodou`, { merge: false, evento: false });
}

const nomeDe = (it) => (it !== null && typeof it === 'object' && typeof it.nome === 'string' ? it.nome : null);

/** O que a base tem e o commit revisado não (`faltam`) e o que tem o mesmo nome com conteúdo diferente (`mudaram`), por nome. */
export function diferencaDeListas(daBase, doRevisado) {
  const lista = (t) => { try { const v = JSON.parse(t); return Array.isArray(v) ? v : null; } catch { return null; } };
  const b = daBase === null ? [] : lista(daBase);
  const r = doRevisado === null ? [] : lista(doRevisado);
  if (b === null || r === null) return { faltam: [], mudaram: [], ilegivel: true };
  const faltam = [];
  const mudaram = [];
  for (const it of b) {
    const nome = nomeDe(it);
    const par = r.find((x) => nome !== null && nomeDe(x) === nome);
    if (par === undefined) faltam.push(nome ?? '(sem nome)');
    else if (!isDeepStrictEqual(par, it)) mudaram.push(nome);
  }
  return { faltam, mudaram, ilegivel: false };
}

/**
 * REQ-GAT-4: o arquivo de mutações DENTRO do escopo da task, nas três versões (ancestral comum entre a branch da entrega e o commit revisado, base e revisado),
 * lido do objeto do git, antes de qualquer rebase. Base mudou desde o ancestral E difere do revisado ⇒ `mutacoes_divergentes`. Base parada ⇒ vale o revisado (#60).
 * Fora do escopo o gate lê a árvore principal e não há o que divergir.
 */
export function conferirDivergencia({ git, wt, entrega, task, base, revisado, norm, noEscopo, Falha }) {
  if (!noEscopo || norm === null) return;
  const objeto = (ref) => {
    try {
      if (git(wt, 'ls-tree', '--name-only', ref, '--', norm) === '') return null;
      return git(wt, 'show', `${ref}:${norm}`);
    } catch (e) {
      throw new Falha('mutacoes_invalidas', `não consegui ler ${norm} em ${ref.slice(0, 12)}: ${e.message}`, { merge: false, evento: false });
    }
  };
  let ancestral;
  try { ancestral = git(wt, 'merge-base', `refs/heads/${base}`, revisado); } catch (e) {
    throw new Falha('mutacoes_invalidas', `sem ancestral comum entre ${base} e o commit revisado (${e.message}): não consigo comparar ${norm}`, { merge: false, evento: false });
  }
  const daBase = objeto(`refs/heads/${base}`);
  const doAncestral = objeto(ancestral);
  const doRevisado = objeto(revisado);
  if (daBase === doAncestral || daBase === doRevisado) return;
  const { faltam, mudaram, ilegivel } = diferencaDeListas(daBase, doRevisado);
  const detalhe = ilegivel ? 'não consegui comparar por nome (JSON ilegível)' : `faltam: ${faltam.join(', ') || 'nenhuma'}; mudaram: ${mudaram.join(', ') || 'nenhuma'}`;
  throw new Falha(
    'mutacoes_divergentes',
    `${norm} mudou em ${base} depois do ancestral comum (${ancestral.slice(0, 12)}) e difere do commit revisado de ${task}; ${detalhe}. Nada foi integrado. Saída (pede o remoto origin com a base da entrega: task com merge lê origin/<base> e sem ele o integrar recusa com linha_principal_ilegivel): na worktree, \`git merge -m "chore(${entrega}): traz a base da entrega" ${base}\` (o assunto padrão do git reprova no padrão de commit), depois \`concluir ${task} --motivo gate\` e revisor novo; copiar só as que faltam não basta, porque sem trazer a base o ancestral não anda`,
    { merge: false, evento: false, faltam, mudaram },
  );
}

/** Há merge entre a base e o commit revisado? */
export function temMerge(git, wt, base, revisado) {
  // `--min-parents=2` e não `--merges`: o teste `integrar-recusa-worktree-suja` lê o log do git por /rebase|merge/ e o `iniciar revisor` também passa por aqui.
  return git(wt, 'rev-list', '--min-parents=2', '--max-count=1', `refs/heads/${base}..${revisado}`) !== '';
}

/** `rebase`, `rebase-merges` ou `nenhum` (a base já é ancestral da task). */
export function estrategiaDeRebase({ ancestral, merge }) {
  if (ancestral) return 'nenhum';
  return merge ? 'rebase-merges' : 'rebase';
}

/** REQ-GAT-3: a linha principal é `origin/<entrega.base>` DEPOIS de 1 `fetch` do próprio CLI. Falhou ⇒ `linha_principal_ilegivel`, nada é integrado. */
export function lerLinhaPrincipal({ git, raiz, nome, Falha }) {
  const ref = `refs/remotes/origin/${nome}`;
  try {
    git(raiz, 'fetch', '--no-tags', '--quiet', 'origin', `+refs/heads/${nome}:${ref}`);
    return { ref, sha: git(raiz, 'rev-parse', '--verify', `${ref}^{commit}`) };
  } catch (e) {
    throw new Falha('linha_principal_ilegivel', `não consegui ler a linha principal origin/${nome} (fetch do CLI: ${e.message}); a task tem merge e a conferência depende dela; nada foi integrado`, { merge: false, evento: false });
  }
}

/** `git merge-tree --write-tree` pede git 2.38: confere a versão antes de depender dela. */
export function versaoDoGitServe(texto) {
  const m = /git version (\d+)\.(\d+)/.exec(texto);
  return m !== null && (Number(m[1]) > 2 || (Number(m[1]) === 2 && Number(m[2]) >= 38));
}

/**
 * Os merges da task (os que a linha principal não alcança), cada um comparado com o merge automático dos MESMOS pais (`git merge-tree --write-tree`).
 * Arquivo em conflito, ou diferente do automático, é o que o autor decidiu à mão: precisa estar no escopo e vai listado. `merge-tree` indisponível ou octopus ⇒ recusa, nunca pula.
 */
export function conferirMerges({ git, ambienteGit, wt, base, revisado, linha, escopoEfetivo, Falha }) {
  const nada = { merge: false, evento: false };
  // `linha` nula ⇒ TODOS os merges de base..revisado, os da própria linha principal também (é o que o `--rebase-merges` reescreve).
  const lidos = git(wt, 'rev-list', '--min-parents=2', '--parents', `refs/heads/${base}..${revisado}`, ...(linha ? ['--not', linha] : [])).split('\n').filter(Boolean);
  const merges = [];
  if (lidos.length > 0) {
    const v = spawnSync('git', ['--version'], { encoding: 'utf8', env: ambienteGit() });
    if (!versaoDoGitServe(String(v.stdout ?? ''))) throw new Falha('merge_tree_indisponivel', `git merge-tree --write-tree pede git 2.38 ou mais (${String(v.stdout ?? v.error?.message ?? '').trim() || 'git ausente'}); a comparação do merge com o automático não pode ser pulada; nada foi integrado`, nada);
  }
  for (const l of lidos) {
    const [sha, ...pais] = l.split(' ');
    if (pais.length !== 2) throw new Falha('merge_nao_conferivel', `o merge ${sha.slice(0, 12)} tem ${pais.length} pais: só conferi merge de 2 pais; nada foi integrado`, nada);
    const r = spawnSync('git', ['-C', wt, 'merge-tree', '--write-tree', '--name-only', '--no-messages', pais[0], pais[1]], { encoding: 'utf8', env: ambienteGit(), maxBuffer: 64 * 1024 * 1024 });
    if (r.error || (r.status !== 0 && r.status !== 1)) {
      throw new Falha('merge_tree_indisponivel', `git merge-tree --write-tree saiu com ${r.error ? r.error.message : `código ${r.status}`} no merge ${sha.slice(0, 12)}: ${String(r.stderr ?? '').trim().split('\n').slice(-2).join(' / ')}; a comparação não pode ser pulada; nada foi integrado`, nada);
    }
    const [arvore, ...resto] = String(r.stdout).split('\n');
    if (!/^[0-9a-f]{40,64}$/.test(arvore)) throw new Falha('merge_tree_indisponivel', `git merge-tree devolveu saída ilegível no merge ${sha.slice(0, 12)}; nada foi integrado`, nada);
    const emConflito = [];
    for (const nome of resto) { if (nome === '') break; emConflito.push(nome); }
    let diferentes;
    try { diferentes = git(wt, '-c', 'core.quotePath=off', 'diff-tree', '-r', '--name-only', '--no-renames', arvore, `${sha}^{tree}`).split('\n').filter(Boolean); } catch (e) {
      throw new Falha('merge_tree_indisponivel', `não consegui comparar o merge ${sha.slice(0, 12)} com o automático (${e.message}); nada foi integrado`, nada);
    }
    const arquivos = [...new Set([...emConflito, ...diferentes])].sort();
    merges.push({ merge: sha, conflito: emConflito.sort(), arquivos, fora: arquivos.filter((a) => !dentroDoEscopo(escopoEfetivo, a)) });
  }
  return merges;
}

/** A linha de relato de cada merge, para o `relato` do integrar e para o item do revisor. */
export function relatoDosMerges(merges) {
  return merges.map((m) => `merge ${m.merge.slice(0, 12)}: ${m.arquivos.length === 0 ? 'igual ao automático' : `resolvido à mão em ${m.arquivos.join(', ')}${m.conflito.length > 0 ? ` (conflito: ${m.conflito.join(', ')})` : ''}`}`);
}

/**
 * `git rebase --rebase-merges` refaz cada merge pelo automático e PERDE a emenda manual feita no commit de merge (rc 0, sem aviso). Merge decidido à mão (arquivo em `arquivos`)
 * com a base fora da task ⇒ recusa antes do rebase; base já ancestral (sem rebase) o merge segue como foi revisado.
 */
export function recusarMergeAMaoSemBase({ merges, estrategia, entrega, task, base, Falha }) {
  if (estrategia !== 'rebase-merges') return;
  const aMao = merges.filter((m) => m.arquivos.length > 0);
  if (aMao.length === 0) return;
  throw new Falha(
    'merge_a_mao_sem_base',
    `${base} andou depois do merge de ${task} e o merge foi decidido à mão em ${aMao.map((m) => `${m.merge.slice(0, 12)} (${m.arquivos.join(', ')})`).join('; ')}: o rebase refaria o merge pelo automático e perderia essa resolução. Nada foi integrado. Saída: na worktree, traga a base de novo (\`git merge -m "chore(${entrega}): traz a base da entrega" ${base}\`, com a resolução à mão outra vez se preciso; o assunto padrão do git reprova no padrão de commit), \`concluir ${task} --motivo gate\` e revisor novo`,
    { merge: false, evento: false, merges: aMao.map((m) => ({ merge: m.merge, arquivos: m.arquivos })) },
  );
}

/** Merge com arquivo decidido à mão fora do escopo reprova: resolver descartando o lado da linha principal não passa calado. */
export function recusarMergeForaDoEscopo(merges, Falha) {
  const fora = merges.filter((m) => m.fora.length > 0);
  if (fora.length === 0) return;
  throw new Falha('merge_fora_do_escopo', `merge resolvido à mão em arquivo fora do escopo da task: ${fora.map((m) => `${m.merge.slice(0, 12)} (${m.fora.join(', ')})`).join('; ')}; nada foi integrado`, { merge: false, evento: false, merges: fora });
}
