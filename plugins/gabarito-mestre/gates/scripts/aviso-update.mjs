/**
 * Aviso de update do plugin (GM-24 T2, REQ-UPD-1 e REQ-UPD-2): cache da última release, versão em uso, escopo da instalação e o comando exato.
 * Zero dependência, nunca lança, nunca espera rede: o refresh é um filho destacado (`--renovar`) que o pai não aguarda.
 * Dado público (GET sem token, User-Agent genérico); nenhum dado do usuário sai da máquina.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ehEntrypoint } from '../lib/cli.mjs';
import { dirConfigClaude, ehConfigPadrao } from '../lib/config-claude.mjs';
import { git, raizDoRepo } from '../lib/git.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ_PLUGIN = resolve(AQUI, '..', '..');
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const SEMVER_FINAL = /^\d+\.\d+\.\d+$/;
const HORA = 3_600_000;
const TETO_CORPO = 1024 * 1024;
const PRAZO_GET_MS = 10_000;
const WATCHDOG_MS = 12_000;
const UA = 'gabarito-mestre-aviso-update';

// ───────────────────────────────────────────────────────────── puras

/** Precedência SemVer (prerelease < final; identificadores numéricos < alfanuméricos; comparação numérica). Entrada ilegível ⇒ 0. */
export function compararSemver(a, b) {
  const pa = SEMVER.exec(String(a));
  const pb = SEMVER.exec(String(b));
  if (!pa || !pb) return 0;
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  const ra = pa[4];
  const rb = pb[4];
  if (ra === undefined && rb === undefined) return 0;
  if (ra === undefined) return 1;
  if (rb === undefined) return -1;
  const ia = ra.split('.');
  const ib = rb.split('.');
  for (let i = 0; i < Math.max(ia.length, ib.length); i++) {
    if (ia[i] === undefined) return -1;
    if (ib[i] === undefined) return 1;
    const na = /^\d+$/.test(ia[i]);
    const nb = /^\d+$/.test(ib[i]);
    if (na && nb) {
      const d = Number(ia[i]) - Number(ib[i]);
      if (d !== 0) return d < 0 ? -1 : 1;
    } else if (na !== nb) {
      return na ? -1 : 1;
    } else if (ia[i] !== ib[i]) {
      return ia[i] < ib[i] ? -1 : 1;
    }
  }
  return 0;
}

const escapaRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Maior semver entre as releases publicadas (sem draft, sem prerelease) com tag `<nome>--vX.Y.Z`; nenhuma ⇒ null. */
export function escolherUltima(releases, nome) {
  if (!Array.isArray(releases) || typeof nome !== 'string' || nome === '') return null;
  const re = new RegExp(`^${escapaRegex(nome)}--v(\\d+\\.\\d+\\.\\d+)$`);
  let melhor = null;
  for (const r of releases) {
    if (r === null || typeof r !== 'object' || r.draft === true || r.prerelease === true) continue;
    const m = typeof r.tag_name === 'string' ? re.exec(r.tag_name) : null;
    if (!m) continue;
    if (melhor === null || compararSemver(m[1], melhor.ultima) > 0) {
      melhor = { ultima: m[1], tag: r.tag_name, url: typeof r.html_url === 'string' ? r.html_url : null };
    }
  }
  return melhor;
}

/** Arquivo do cache por máquina. */
export function caminhoCache(env = process.env) {
  const e = env ?? {};
  if (typeof e.GABARITO_CACHE_RELEASE === 'string' && e.GABARITO_CACHE_RELEASE !== '') return e.GABARITO_CACHE_RELEASE;
  const base = typeof e.XDG_CACHE_HOME === 'string' && e.XDG_CACHE_HOME !== '' ? e.XDG_CACHE_HOME : join(typeof e.HOME === 'string' && e.HOME !== '' ? e.HOME : homedir(), '.cache');
  return join(base, 'gabarito-mestre', 'ultima-release.json');
}

const dataValida = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s));
const strOuNull = (v) => v === null || typeof v === 'string';

/** Lê o cache; qualquer problema (ausente, JSON ruim, formato ≠ 1, forma errada) ⇒ null. */
export function lerCache(arquivo) {
  try {
    const c = JSON.parse(readFileSync(arquivo, 'utf8'));
    if (c === null || typeof c !== 'object' || Array.isArray(c) || c.formato !== 1) return null;
    if (c.ultima !== null && !(typeof c.ultima === 'string' && SEMVER_FINAL.test(c.ultima))) return null;
    if (!strOuNull(c.tag) || !strOuNull(c.url)) return null;
    if (c.consultadoEm !== null && !dataValida(c.consultadoEm)) return null;
    if (!dataValida(c.tentativaEm)) return null;
    return { formato: 1, ultima: c.ultima, tag: c.tag, url: c.url, consultadoEm: c.consultadoEm, tentativaEm: c.tentativaEm };
  } catch {
    return null;
  }
}

/** Datas mais de 1 h no futuro valem como ausentes (relógio errado ou arquivo adulterado). */
const horaDe = (iso, agoraMs) => {
  if (typeof iso !== 'string') return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) || t > agoraMs + HORA ? null : t;
};

/** Consulta vencida (> 24 h ou ausente) E tentativa vencida (> 1 h ou ausente). */
export function precisaRenovar(cache, agoraMs) {
  if (cache === null || cache === undefined) return true;
  const consultado = horaDe(cache.consultadoEm, agoraMs);
  const tentativa = horaDe(cache.tentativaEm, agoraMs);
  const consultaVencida = consultado === null || agoraMs - consultado > 24 * HORA;
  const tentativaVencida = tentativa === null || agoraMs - tentativa > HORA;
  return consultaVencida && tentativaVencida;
}

/** Override de teste só nas 3 formas aceitas: http loopback com porta, ou https://api.github.com. Sem credencial na URL. */
function overrideValido(valor) {
  try {
    const u = new URL(valor);
    if (u.username !== '' || u.password !== '') return false;
    if (u.protocol === 'http:') return (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && u.port !== '';
    return u.protocol === 'https:' && u.hostname === 'api.github.com';
  } catch {
    return false;
  }
}

const ehLoopback = (valor) => {
  try {
    const u = new URL(valor);
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && u.port !== '';
  } catch {
    return false;
  }
};

/** URL do GET: override validado, ou derivada do `repository` do plugin.json. Fora da forma ⇒ null (silêncio). */
export function urlDaFonte(pluginJson, env = process.env) {
  const o = (env ?? {}).GABARITO_RELEASES_URL;
  if (typeof o === 'string' && o !== '') return overrideValido(o) ? o : null;
  const repo = pluginJson && typeof pluginJson === 'object' ? pluginJson.repository : null;
  const m = typeof repo === 'string' ? /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(repo) : null;
  if (!m || /^\.+$/.test(m[1]) || /^\.+$/.test(m[2])) return null;
  return `https://api.github.com/repos/${m[1]}/${m[2]}/releases?per_page=100`;
}

const real = (p) => {
  try { return realpathSync(p); } catch { return resolve(String(p)); }
};

/** Raízes que identificam o projeto: toplevel do git e o checkout principal (worktree do loop). Sem git, só a 1ª. */
export function raizesDoProjeto(cwd) {
  const raizes = [];
  try {
    raizes.push(raizDoRepo(cwd));
    try {
      const comum = git(['rev-parse', '--git-common-dir'], cwd);
      raizes.push(dirname(realpathSync(resolve(cwd, comum))));
    } catch { /* sem git ou sem worktree */ }
  } catch { /* nunca lança */ }
  return [...new Set(raizes)];
}

/** Qual entrada de `installed_plugins.json` carregou este `pluginRoot`, e em que escopo. `project` vence `user`; `managed` ou sem match ⇒ null. */
export function instalacaoEmUso({ installed, nome, pluginRoot, raizes }) {
  try {
    const plugins = installed?.plugins;
    if (plugins === null || typeof plugins !== 'object' || typeof nome !== 'string') return null;
    const raizesReais = (raizes ?? []).map(real);
    const alvo = real(pluginRoot);
    const cand = [];
    for (const [chave, lista] of Object.entries(plugins)) {
      if (!chave.startsWith(`${nome}@`) || !Array.isArray(lista)) continue;
      for (const e of lista) {
        if (e === null || typeof e !== 'object' || typeof e.installPath !== 'string' || real(e.installPath) !== alvo) continue;
        cand.push({ chave, e });
      }
    }
    const montar = ({ chave, e }) => ({ chave, escopo: e.scope, projectPath: typeof e.projectPath === 'string' ? e.projectPath : null, versao: String(e.version ?? '') });
    const doProjeto = (c) => (c.e.scope === 'project' || c.e.scope === 'local') && typeof c.e.projectPath === 'string' && raizesReais.includes(real(c.e.projectPath));
    const achada = cand.find((c) => c.e.scope === 'project' && doProjeto(c)) ?? cand.find((c) => c.e.scope === 'local' && doProjeto(c)) ?? cand.find((c) => c.e.scope === 'user');
    return achada ? montar(achada) : null;
  } catch {
    return null;
  }
}

const PROIBIDOS = /['"$`\\\u0000-\u001f\u007f]/;
const CHAVE = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$/;

/** `[CLAUDE_CONFIG_DIR=… ]claude plugin update <chave> --scope <escopo>`; caminho com caractere de shell ⇒ null. */
export function montarComando({ chave, escopo, config, home = homedir() }) {
  try {
    if (typeof chave !== 'string' || !CHAVE.test(chave) || !['user', 'project', 'local'].includes(escopo)) return null;
    const dir = config?.dir;
    const certo = config?.certo === true;
    let prefixo = '';
    if (certo && typeof dir === 'string' && !ehConfigPadrao(dir, home)) {
      if (PROIBIDOS.test(dir) || PROIBIDOS.test(home)) return null;
      const rel = relative(home, dir);
      prefixo = rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) ? `CLAUDE_CONFIG_DIR="$HOME/${rel}" ` : `CLAUDE_CONFIG_DIR='${dir}' `;
    }
    return { comando: `${prefixo}claude plugin update ${chave} --scope ${escopo}`, ondeRodar: escopo === 'user' ? 'conta' : 'projeto', configIncerta: !certo };
  } catch {
    return null;
  }
}

// ───────────────────────────────────────────────────────────── refresh destacado

/** Corpo do `--renovar`: grava `tentativaEm` antes do GET; falha nunca toca `ultima` nem `consultadoEm`. */
export async function renovar({ arquivo, url, nome, timeoutMs = PRAZO_GET_MS, agora = Date.now() }) {
  const gravar = (c) => {
    const tmp = `${arquivo}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(c)}\n`);
    renameSync(tmp, arquivo);
  };
  try {
    mkdirSync(dirname(arquivo), { recursive: true });
    const antes = lerCache(arquivo) ?? { formato: 1, ultima: null, tag: null, url: null, consultadoEm: null };
    const iso = new Date(agora).toISOString();
    gravar({ formato: 1, ultima: antes.ultima, tag: antes.tag, url: antes.url, consultadoEm: antes.consultadoEm, tentativaEm: iso });
    const sinal = AbortSignal.timeout(timeoutMs);
    const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': UA }, redirect: 'error', signal: sinal });
    if (res.status !== 200 || !res.body) return;
    const partes = [];
    let total = 0;
    const leitor = res.body.getReader();
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      total += value.byteLength;
      if (total > TETO_CORPO) { await leitor.cancel().catch(() => {}); return; }
      partes.push(value);
    }
    const releases = JSON.parse(Buffer.concat(partes).toString('utf8'));
    if (!Array.isArray(releases)) return;
    const u = escolherUltima(releases, nome);
    gravar({ formato: 1, ultima: u?.ultima ?? null, tag: u?.tag ?? null, url: u?.url ?? null, consultadoEm: iso, tentativaEm: iso });
  } catch {
    /* falha de rede, HTTP, corpo ou disco: silêncio */
  }
}

const VARS_DO_FILHO = ['PATH', 'HOME', 'XDG_CACHE_HOME', 'GABARITO_CACHE_RELEASE', 'GABARITO_RELEASES_URL'];

/** Dispara `aviso-update.mjs --renovar` destacado; o pai não espera nem herda stdio. Exceção engolida. */
export function dispararRenovacao({ spawner = spawn, env = process.env } = {}) {
  try {
    const e = env ?? {};
    const filho = {};
    for (const k of VARS_DO_FILHO) if (typeof e[k] === 'string') filho[k] = e[k];
    if (typeof e.GABARITO_RELEASE_TIMEOUT_MS === 'string' && ehLoopback(e.GABARITO_RELEASES_URL)) filho.GABARITO_RELEASE_TIMEOUT_MS = e.GABARITO_RELEASE_TIMEOUT_MS;
    const proc = spawner(process.execPath, [fileURLToPath(import.meta.url), '--renovar'], { detached: true, stdio: 'ignore', env: filho });
    proc?.on?.('error', () => {});
    proc?.unref?.();
  } catch {
    /* silêncio */
  }
}

// ───────────────────────────────────────────────────────────── avaliação

const naoConferido = (motivo) => ({ estado: 'nao-conferido', motivo });

function lerInstalled(installedPlugins, env, config) {
  if (installedPlugins !== null && typeof installedPlugins === 'object') return installedPlugins;
  const caminho = typeof installedPlugins === 'string' ? installedPlugins : env.GABARITO_INSTALLED_PLUGINS ?? join(config.dir, 'plugins', 'installed_plugins.json');
  try {
    return JSON.parse(readFileSync(caminho, 'utf8'));
  } catch {
    return null;
  }
}

/** Estado do plugin em uso frente à última release. Nunca lança; nunca espera rede. */
export function avaliarUpdate({ pluginRoot, cwd, agora = Date.now(), env = process.env, renovar: querRenovar = false, spawner, installedPlugins, transcriptPath } = {}) {
  try {
    const e = env ?? {};
    if (e.GABARITO_AVISO_UPDATE === '0') return naoConferido('aviso desligado');
    if (e.CI !== undefined && e.CI !== '') return naoConferido('CI');
    let pj;
    try { pj = JSON.parse(readFileSync(join(pluginRoot, '.claude-plugin', 'plugin.json'), 'utf8')); } catch { return naoConferido('sem plugin.json'); }
    if (pj === null || typeof pj !== 'object' || typeof pj.name !== 'string') return naoConferido('sem plugin.json');
    const emUso = pj.version;
    if (typeof emUso !== 'string' || !SEMVER.test(emUso)) return naoConferido('versão ilegível');

    let cache = lerCache(caminhoCache(e));
    if (cache !== null && (horaDe(cache.consultadoEm, agora) === null && cache.consultadoEm !== null)) cache = null; // data futura vale como ausente
    if (querRenovar && precisaRenovar(cache, agora) && urlDaFonte(pj, e) !== null) dispararRenovacao({ spawner: spawner ?? spawn, env: e });
    if (cache === null) return naoConferido('sem cache de release');
    if (cache.ultima === null) return naoConferido('sem release válida');
    const ultima = cache.ultima;
    if (compararSemver(emUso, ultima) >= 0) return { estado: 'em-dia', emUso, ultima };

    const config = dirConfigClaude(e, { transcriptPath });
    const installed = lerInstalled(installedPlugins, e, config);
    const uso = instalacaoEmUso({ installed, nome: pj.name, pluginRoot, raizes: raizesDoProjeto(cwd ?? process.cwd()) });
    if (uso === null) return naoConferido('instalação não identificada');
    const cmd = montarComando({ chave: uso.chave, escopo: uso.escopo, config, home: homedir() });
    if (cmd === null) return naoConferido('comando indisponível');
    const consultado = horaDe(cache.consultadoEm, agora);
    const horasCache = consultado === null ? 0 : Math.max(0, Math.floor((agora - consultado) / HORA));
    return { estado: 'atras', emUso, ultima, horasCache, chave: uso.chave, escopo: uso.escopo, comando: cmd.comando, ondeRodar: cmd.ondeRodar, configIncerta: cmd.configIncerta, installed };
  } catch {
    return naoConferido('erro');
  }
}

/** Outras instalações do plugin atrás da `ultima` (para o doctor). `existe` é false quando o `projectPath` sumiu. */
export function instalacoesAtras({ installed, nome, ultima, excluirChave, excluirInstallPath, excluirEscopo, excluirProjectPath }) {
  const saida = [];
  try {
    const plugins = installed?.plugins;
    if (plugins === null || typeof plugins !== 'object') return saida;
    const excluir = excluirInstallPath === undefined ? null : real(excluirInstallPath);
    for (const [chave, lista] of Object.entries(plugins)) {
      if (!chave.startsWith(`${nome}@`) || !Array.isArray(lista)) continue;
      for (const e of lista) {
        if (e === null || typeof e !== 'object' || typeof e.version !== 'string' || !SEMVER.test(e.version)) continue;
        if (compararSemver(e.version, ultima) >= 0) continue;
        const mesma = chave === excluirChave && excluir !== null && typeof e.installPath === 'string' && real(e.installPath) === excluir
          && (excluirEscopo === undefined || e.scope === excluirEscopo)
          && (excluirProjectPath === undefined || (typeof e.projectPath === 'string' ? real(e.projectPath) : null) === (excluirProjectPath === null ? null : real(excluirProjectPath)));
        if (mesma) continue;
        const projectPath = typeof e.projectPath === 'string' ? e.projectPath : null;
        saida.push({ escopo: e.scope, projectPath, versao: e.version, existe: projectPath === null ? true : existsSync(projectPath) });
      }
    }
  } catch { /* nunca lança */ }
  return saida;
}

// ───────────────────────────────────────────────────────────── CLI

if (ehEntrypoint(import.meta.url)) {
  setTimeout(() => process.exit(0), WATCHDOG_MS); // watchdog duro, sem unref
  if (process.argv.includes('--renovar')) {
    let nome = null;
    let pj = null;
    try {
      pj = JSON.parse(readFileSync(join(RAIZ_PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));
      nome = pj.name;
    } catch { /* sem plugin.json */ }
    const url = urlDaFonte(pj, process.env);
    const t = Number(process.env.GABARITO_RELEASE_TIMEOUT_MS);
    const timeoutMs = ehLoopback(process.env.GABARITO_RELEASES_URL) && Number.isFinite(t) && t > 0 ? t : PRAZO_GET_MS;
    if (url !== null && typeof nome === 'string') await renovar({ arquivo: caminhoCache(process.env), url, nome, timeoutMs });
  }
  process.exit(0);
}
