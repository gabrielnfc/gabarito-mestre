/**
 * GM-32 T13 (REQ-GAT-2): suíte verde guardada no próprio checkout, para o gate não rodar de novo o que já passou naquela árvore, naquele ambiente.
 *
 * A entrada (`.harness/contexto/gate-suites/<chave>.json`) guarda a saída e o rc 0, nunca o veredito: o gate RECONTA a saída guardada, então uma contagem corrigida
 * vale sem rodar de novo. Chave = hash de: árvore do git (com o que está alterado e o que é novo; o que o git ignora não entra), comando, cwd, recursos,
 * versão do node e `PATH`, `NODE_OPTIONS`, `CI`, `TZ`, `LANG`, mais o estado dos arquivos IGNORADOS pelo git fora de `.harness/` e `.tmp-gabarito/` (caminho, tamanho e data,
 * sem ler o conteúdo; de pasta ignorada, a data dela e os manifestos de instalação). Só os hashes vão ao arquivo, nunca o valor de variável nem o comando.
 *
 * O que a PRÓPRIA suíte escreveu em ignorados (`coverage/`, cache) não entra na chave: o gate tira a foto dos ignorados antes e depois de rodar e a entrada guarda
 * `escreveu`, a lista do que mudou; na busca, esses caminhos saem da foto. Manifesto de instalação nunca sai da chave: se a suíte o muda, ela não é guardada.
 * Só vale onde o git ignora a pasta do cache (senão a árvore sujaria). Qualquer falha aqui vira "roda a suíte": o cache nunca decide nada por si.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const PASTA_CACHE_SUITES = '.harness/contexto/gate-suites';
/** Variáveis do ambiente que entram na chave (as outras não mudam o resultado de uma suíte reprodutível). */
export const VARIAVEIS_DO_AMBIENTE = ['PATH', 'NODE_OPTIONS', 'CI', 'TZ', 'LANG'];
/** Arquivos que o gerenciador de pacotes grava ao instalar, dentro de cada pasta ignorada (`node_modules/`). */
export const MANIFESTOS_DE_INSTALACAO = ['.package-lock.json', '.modules.yaml', '.yarn-integrity', '.yarn-state.yml', '.pnpm/lock.yaml', '.pnpm-workspace-state.json'];
/** Teto da saída guardada. */
export const TETO_SAIDA_BYTES = 4 * 1024 * 1024;

const FORA = /^(?:\.harness|\.tmp-gabarito)(?:\/|$)/;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const git = (wt, args, extra = {}) => execFileSync('git', ['-C', wt, '-c', 'core.quotePath=off', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024, ...extra });

/** Hash da chave sem os ignorados (esses entram separados, porque a lista do que a suíte escreveu só se conhece depois). */
export function chaveBase({ arvore, cmd, cwd, recursos, env, node }) {
  return sha(JSON.stringify(['gate-suite-v1', arvore, cmd, cwd ?? '', [...(recursos ?? [])].sort(), node, VARIAVEIS_DO_AMBIENTE.map((k) => env?.[k] ?? null)]));
}

/** Hash da árvore do git com o que está alterado e o que é novo (não ignorado: `.harness/contexto/` e `.tmp-gabarito/` ficam de fora porque o git os ignora), calculado num índice temporário: o índice de verdade não muda. */
export function arvoreDe(wt) {
  const idx = git(wt, ['rev-parse', '--path-format=absolute', '--git-path', 'index']).trim();
  const tmp = mkdtempSync(join(tmpdir(), 'gate-arvore-'));
  try {
    const copia = join(tmp, 'index');
    if (existsSync(idx)) copyFileSync(idx, copia);
    const env = { ...process.env, GIT_INDEX_FILE: copia };
    git(wt, ['add', '-A', '--', '.'], { env });
    const arvore = git(wt, ['write-tree'], { env }).trim();
    // assume-unchanged (h) e skip-worktree (S): o git não relê o arquivo, então a árvore não vê a mudança; o conteúdo entra na chave
    const sem = git(wt, ['ls-files', '-v', '-z']).split('\0').filter((l) => /^[hS] /.test(l)).map((l) => l.slice(2)).sort();
    if (sem.length === 0) return arvore;
    return sha(JSON.stringify([arvore, sem.map((p) => { try { return [p, sha(readFileSync(join(wt, p)))]; } catch { return [p, 'ausente']; } })]));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Tamanho e data, sem ler o conteúdo; pasta só pela data (o tamanho dela varia com o sistema de arquivos). */
function marca(p) {
  try {
    const s = lstatSync(p);
    return s.isDirectory() ? `d:${Math.round(s.mtimeMs)}` : `${s.size}:${Math.round(s.mtimeMs)}`;
  } catch {
    return 'ausente';
  }
}

/** Foto dos ignorados fora de `.harness/` e `.tmp-gabarito/`: `itens` (arquivo ou pasta ignorada inteira, com `/` no fim) e `manifestos` (de instalação, dentro das pastas). */
export function fotoDosIgnorados(wt) {
  const lista = git(wt, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']).split('\0').filter((p) => p && !FORA.test(p));
  const itens = new Map();
  const manifestos = new Map();
  for (const p of lista) {
    itens.set(p, marca(join(wt, p)));
    if (!p.endsWith('/')) continue;
    for (const m of MANIFESTOS_DE_INSTALACAO) {
      const v = marca(join(wt, p, m));
      if (v !== 'ausente') manifestos.set(p + m, v);
    }
  }
  return { itens, manifestos };
}

/** Hash da foto sem os caminhos que a suíte escreveu; os manifestos de instalação ficam sempre. */
export function hashDosIgnorados(foto, escreveu = []) {
  const fora = new Set(escreveu);
  const linhas = [...foto.itens].filter(([p]) => !fora.has(p)).map(([p, v]) => `i ${p} ${v}`);
  for (const [p, v] of foto.manifestos) linhas.push(`m ${p} ${v}`);
  return sha(linhas.sort().join('\n'));
}

/** Caminhos de `itens` que aparecem, somem ou mudam entre as duas fotos. */
export function mudaram(antes, depois) {
  const todos = new Set([...antes.itens.keys(), ...depois.itens.keys()]);
  return [...todos].filter((p) => antes.itens.get(p) !== depois.itens.get(p)).sort();
}

/** Algum manifesto de instalação mudou (ou apareceu, ou sumiu) entre as duas fotos. */
export function manifestoMudou(antes, depois) {
  const todos = new Set([...antes.manifestos.keys(), ...depois.manifestos.keys()]);
  return [...todos].some((p) => antes.manifestos.get(p) !== depois.manifestos.get(p));
}

/** O git ignora a pasta do cache? Sem isso gravar nela sujaria a árvore do gate seguinte. */
function pastaIgnorada(wt) {
  try {
    git(wt, ['check-ignore', '-q', '--', `${PASTA_CACHE_SUITES}/x.json`]);
    return true;
  } catch {
    return false;
  }
}

/** Abre o cache deste gate: árvore e foto dos ignorados de antes de rodar. null (sem cache, as suítes rodam) em qualquer falha ou pasta não ignorada. */
export function abrirCache({ wt, env, node = process.version }) {
  try {
    if (!pastaIgnorada(wt)) return null;
    return { wt, env: env ?? process.env, node, arvore: arvoreDe(wt), antes: fotoDosIgnorados(wt) };
  } catch {
    return null;
  }
}

const caminho = (wt, base) => join(wt, PASTA_CACHE_SUITES, `${base}.json`);

/** A entrada guardada para esta suíte, se a chave inteira confere; arquivo torto, de outra forma ou de outra chave vale como ausente. */
export function procurar(cache, { cmd, cwd, recursos }) {
  try {
    const base = chaveBase({ arvore: cache.arvore, cmd, cwd, recursos, env: cache.env, node: cache.node });
    const e = JSON.parse(readFileSync(caminho(cache.wt, base), 'utf8'));
    const ok = e !== null && typeof e === 'object' && !Array.isArray(e) && e.v === 1 && e.rc === 0 && typeof e.out === 'string'
      && typeof e.ms === 'number' && e.escreveu?.every?.((p) => typeof p === 'string') === true;
    if (!ok || e.ignorados !== hashDosIgnorados(cache.antes, e.escreveu)) return null;
    return { out: e.out, ms: e.ms };
  } catch {
    return null;
  }
}

/** Grava a entrada de uma suíte que rodou verde (rc 0, sem sinal nem prazo). `depois` = foto dos ignorados depois de todas as suítes. Devolve se gravou. */
export function guardar(cache, { cmd, cwd, recursos, out, ms }, depois) {
  try {
    if (typeof out !== 'string' || Buffer.byteLength(out) > TETO_SAIDA_BYTES) return false;
    if (manifestoMudou(cache.antes, depois)) return false;
    const escreveu = mudaram(cache.antes, depois);
    const base = chaveBase({ arvore: cache.arvore, cmd, cwd, recursos, env: cache.env, node: cache.node });
    const f = caminho(cache.wt, base);
    mkdirSync(join(cache.wt, PASTA_CACHE_SUITES), { recursive: true });
    const tmp = `${f}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ v: 1, rc: 0, ms: Math.round(ms), out, escreveu, ignorados: hashDosIgnorados(cache.antes, escreveu) }));
    renameSync(tmp, f);
    return true;
  } catch {
    return false;
  }
}
