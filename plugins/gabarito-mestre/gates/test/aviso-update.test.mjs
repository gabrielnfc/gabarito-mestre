/**
 * Testes de `scripts/aviso-update.mjs` (GM-24 T2, REQ-UPD-1 e REQ-UPD-2). Rede só em loopback (`node:http` em 127.0.0.1); o env dos filhos nunca tem `CI`.
 *
 * MUTAÇÕES PRESCRITAS (arquivo: gates/scripts/aviso-update.mjs; cada uma tem que derrubar o teste nomeado):
 *  MU1-a aceitar prerelease                          ⇒ `release-filtra-prefixo-draft-prerelease`
 *  MU1-b usar o 1º da lista                          ⇒ `release-semver-nao-latest`
 *  MU1-c sem recuo de 1 h                            ⇒ `cache-24h-e-recuo-1h`
 *  MU1-d repassar o env inteiro ao filho             ⇒ `renovar-sem-token-ua-generico` e `disparo-env-minimo-destacado`
 *  MU1-e stdio 'inherit' no disparo                  ⇒ `disparo-env-minimo-destacado` e `pai-nao-espera-o-filho`
 *  MU1-f sem teto de 1 MiB                           ⇒ `renovar-corpo-acima-do-teto-nao-grava`
 *  MU1-g gravar tentativaEm só depois do GET         ⇒ `renovar-servidor-mudo-sai`
 *  MU2-a escopo pela 1ª entrada                      ⇒ `escopo-project-por-projectPath`
 *  MU2-b omitir `--scope user`                       ⇒ `comando-scope-sempre`
 *  MU2-c prefixo sempre                              ⇒ `comando-pasta-padrao-sem-prefixo`
 *  MU2-d comparação textual de versão                ⇒ `semver-numerico-e-prerelease-atras-da-final`
 *  n1-a  `CI` antes do interruptor desligado         ⇒ `interruptor-desligado-vence-ci`
 *  MU2-e `project` não vence `user`                  ⇒ `escopo-project-vence-user-no-mesmo-projeto`
 *  MU2-f sem realpath no projectPath                 ⇒ `escopo-project-caminho-com-espaco-e-symlink`
 *  MU2-g sem checkout principal na worktree          ⇒ `raizes-worktree-inclui-checkout-principal`
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  avaliarUpdate, caminhoCache, compararSemver, dispararRenovacao, escolherUltima, instalacaoEmUso, instalacoesAtras,
  lerCache, montarComando, precisaRenovar, raizesDoProjeto, renovar, urlDaFonte,
} from '../scripts/aviso-update.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'aviso-update.mjs');
const tmp = (p = 'au') => mkdtempSync(join(realpathSync(tmpdir()), `${p}-`));
const NOME = 'gabarito-mestre';
const rel = (v, extra = {}) => ({ tag_name: `${NOME}--v${v}`, html_url: `https://example.test/${v}`, draft: false, prerelease: false, ...extra });
const H = 3_600_000;
const AGORA = Date.parse('2026-12-10T12:00:00Z');
const iso = (ms) => new Date(ms).toISOString();

const abertos = [];
after(() => Promise.all(abertos.map((f) => f())));

/** Servidor loopback; `resp(req, res)` decide. Registra pedidos. */
async function servidor(resp) {
  const pedidos = [];
  const s = createServer((req, res) => { pedidos.push({ url: req.url, headers: req.headers }); resp(req, res); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${s.address().port}/repos/o/r/releases?per_page=100`;
  const fechar = () => { if (!s.listening) return Promise.resolve(); s.closeAllConnections(); return new Promise((ok) => s.close(ok)); };
  abertos.push(fechar);
  return { url, pedidos, fechar };
}
const json = (corpo, status = 200) => (_req, res) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(corpo)); };

const esperar = async (cond, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (cond()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };

/** `--renovar` real; resolve com o tempo gasto. `env` explícito, sem `CI`. */
function rodarRenovar(env) {
  const t0 = Date.now();
  return new Promise((ok) => {
    const p = spawn(process.execPath, [SCRIPT, '--renovar'], { env: { PATH: process.env.PATH, ...env }, stdio: 'ignore' });
    p.on('close', (code) => ok({ code, ms: Date.now() - t0 }));
  });
}
const gravarCache = (arq, c) => { mkdirSync(dirname(arq), { recursive: true }); writeFileSync(arq, JSON.stringify({ formato: 1, ultima: null, tag: null, url: null, consultadoEm: null, tentativaEm: iso(AGORA), ...c })); };

// ───────────────────────────── REQ-UPD-1: escolha, cache, renovação

test('release-filtra-prefixo-draft-prerelease', () => {
  const lista = [rel('2.5.0'), rel('2.6.0-alpha.1', { tag_name: `${NOME}--v2.6.0-alpha.1`, prerelease: true }), rel('2.4.9', { draft: true }),
    { tag_name: 'v9.9.9' }, { tag_name: 'outro--v3.0.0' }, rel('2.5.1'), { tag_name: `${NOME}--v2.7.0-rc.1` }, { tag_name: `${NOME}--v2.8` }];
  const u = escolherUltima(lista, NOME);
  assert.equal(u.ultima, '2.5.1');
  assert.equal(u.tag, 'gabarito-mestre--v2.5.1');
  assert.equal(u.url, 'https://example.test/2.5.1');
  assert.equal(escolherUltima([rel('2.5.0', { prerelease: true })], NOME), null);
  assert.equal(escolherUltima('nao-lista', NOME), null);
});

test('release-semver-nao-latest', () => {
  assert.equal(escolherUltima([rel('2.5.0'), rel('2.4.0')], NOME).ultima, '2.5.0');
  assert.equal(escolherUltima([rel('2.4.0'), rel('2.5.0')], NOME).ultima, '2.5.0');
  assert.equal(escolherUltima([rel('2.9.0'), rel('2.10.0'), rel('2.9.5')], NOME).ultima, '2.10.0');
});

test('cache-24h-e-recuo-1h', () => {
  const c = (consultaH, tentativaH) => ({ formato: 1, ultima: '2.5.0', tag: 't', url: null, consultadoEm: iso(AGORA - consultaH * H), tentativaEm: iso(AGORA - tentativaH * H) });
  assert.equal(precisaRenovar(c(23, 23), AGORA), false);
  assert.equal(precisaRenovar(c(25, 25), AGORA), true);
  assert.equal(precisaRenovar(c(25, 0.5), AGORA), false);
  assert.equal(precisaRenovar(null, AGORA), true);
  assert.equal(precisaRenovar({ ...c(25, 25), consultadoEm: null }, AGORA), true);
  assert.equal(precisaRenovar({ ...c(1, 3), consultadoEm: iso(AGORA + 5 * H) }, AGORA), true, 'consulta no futuro > 1 h vale como ausente');
  assert.equal(precisaRenovar({ ...c(1, 3), consultadoEm: iso(AGORA + 0.5 * H) }, AGORA), false, 'até 1 h no futuro ainda vale');
});

test('caminho-cache-override-e-padrao', () => {
  assert.equal(caminhoCache({ GABARITO_CACHE_RELEASE: '/x/y.json', HOME: '/h' }), '/x/y.json');
  assert.equal(caminhoCache({ XDG_CACHE_HOME: '/xdg', HOME: '/h' }), '/xdg/gabarito-mestre/ultima-release.json');
  assert.equal(caminhoCache({ HOME: '/h' }), '/h/.cache/gabarito-mestre/ultima-release.json');
});

test('url-da-fonte-repository-e-override', () => {
  const pj = { repository: 'https://github.com/gabrielnfc/gabarito-mestre' };
  assert.equal(urlDaFonte(pj, {}), 'https://api.github.com/repos/gabrielnfc/gabarito-mestre/releases?per_page=100');
  assert.equal(urlDaFonte({ repository: 'git@github.com:a/b.git' }, {}), null);
  assert.equal(urlDaFonte({}, {}), null);
  assert.equal(urlDaFonte({ repository: 'https://github.com/../b' }, {}), null);
  assert.equal(urlDaFonte(pj, { GABARITO_RELEASES_URL: 'http://127.0.0.1:1234/r' }), 'http://127.0.0.1:1234/r');
  assert.equal(urlDaFonte(pj, { GABARITO_RELEASES_URL: 'http://localhost:1234/r' }), 'http://localhost:1234/r');
  assert.equal(urlDaFonte(pj, { GABARITO_RELEASES_URL: 'https://api.github.com/repos/a/b/releases' }), 'https://api.github.com/repos/a/b/releases');
  for (const ruim of ['http://example.com/r', 'http://127.0.0.1/r', 'https://evil.test/r', 'http://u:p@127.0.0.1:1/r', 'https://api.github.com.evil.test/r', 'nao-url']) {
    assert.equal(urlDaFonte(pj, { GABARITO_RELEASES_URL: ruim }), null, ruim);
  }
});

test('lerCache-forma', () => {
  const d = tmp();
  const f = join(d, 'c.json');
  assert.equal(lerCache(f), null, 'ausente');
  writeFileSync(f, '{nao json');
  assert.equal(lerCache(f), null);
  const ok = { formato: 1, ultima: '2.5.0', tag: 't', url: null, consultadoEm: iso(AGORA), tentativaEm: iso(AGORA) };
  for (const ruim of [{ ...ok, formato: 2 }, { ...ok, ultima: '2.5' }, { ...ok, ultima: '2.5.0-rc.1' }, { ...ok, tentativaEm: 'ontem' }, { ...ok, tag: 5 }, []]) {
    writeFileSync(f, JSON.stringify(ruim));
    assert.equal(lerCache(f), null);
  }
  writeFileSync(f, JSON.stringify({ ...ok, extra: 'ignorado' }));
  assert.deepEqual(lerCache(f), ok);
  writeFileSync(f, JSON.stringify({ ...ok, ultima: null, tag: null, consultadoEm: null }));
  assert.equal(lerCache(f).ultima, null);
});

test('renovar-grava-ultima-e-datas', async () => {
  const s = await servidor(json([rel('2.5.0'), rel('2.6.0'), rel('2.7.0-alpha.1', { prerelease: true })]));
  const arq = join(tmp(), 'sub', 'c.json');
  await renovar({ arquivo: arq, url: s.url, nome: NOME, timeoutMs: 5000, agora: AGORA });
  await s.fechar();
  const c = lerCache(arq);
  assert.equal(c.ultima, '2.6.0');
  assert.equal(c.tag, 'gabarito-mestre--v2.6.0');
  assert.equal(c.url, 'https://example.test/2.6.0');
  assert.equal(c.consultadoEm, iso(AGORA));
  assert.equal(c.tentativaEm, iso(AGORA));
});

test('renovar-nenhuma-valida-grava-null', async () => {
  const s = await servidor(json([rel('2.5.0', { prerelease: true })]));
  const arq = join(tmp(), 'c.json');
  gravarCache(arq, { ultima: '2.4.0', tag: 'x', consultadoEm: iso(AGORA - 30 * H) });
  await renovar({ arquivo: arq, url: s.url, nome: NOME, timeoutMs: 5000, agora: AGORA });
  await s.fechar();
  const c = lerCache(arq);
  assert.equal(c.ultima, null);
  assert.equal(c.consultadoEm, iso(AGORA));
});

test('renovar-falha-nao-apaga', async () => {
  const antes = { ultima: '2.5.0', tag: 'gabarito-mestre--v2.5.0', url: 'https://example.test/2.5.0', consultadoEm: iso(AGORA - 30 * H) };
  for (const resp of [json([], 500), json({ nao: 'lista' }), (_q, res) => res.end('{nao json')]) {
    const s = await servidor(resp);
    const arq = join(tmp(), 'c.json');
    gravarCache(arq, { ...antes, tentativaEm: iso(AGORA - 30 * H) });
    await renovar({ arquivo: arq, url: s.url, nome: NOME, timeoutMs: 5000, agora: AGORA });
    await s.fechar();
    const c = lerCache(arq);
    assert.equal(c.ultima, antes.ultima);
    assert.equal(c.consultadoEm, antes.consultadoEm);
    assert.equal(c.tentativaEm, iso(AGORA), 'tentativaEm novo');
  }
});

test('renovar-corpo-acima-do-teto-nao-grava', async () => {
  const s = await servidor((_q, res) => {
    res.setHeader('content-type', 'application/json');
    res.write('[');
    const bloco = `${JSON.stringify(rel('9.9.9'))},`.repeat(2000);
    let n = 0;
    const escreve = () => { while (n < 400) { n++; if (!res.write(bloco)) return res.once('drain', escreve); } res.end(`${JSON.stringify(rel('9.9.9'))}]`); };
    escreve();
  });
  const arq = join(tmp(), 'c.json');
  gravarCache(arq, { ultima: '2.5.0', tag: 't', consultadoEm: iso(AGORA - 30 * H), tentativaEm: iso(AGORA - 30 * H) });
  await renovar({ arquivo: arq, url: s.url, nome: NOME, timeoutMs: 8000, agora: AGORA });
  await s.fechar();
  assert.equal(lerCache(arq).ultima, '2.5.0', 'corpo > 1 MiB descartado');
});

test('renovar-servidor-mudo-sai', async () => {
  const s = await servidor(() => { /* segura a conexão */ });
  const arq = join(tmp(), 'c.json');
  const r = await rodarRenovar({ GABARITO_CACHE_RELEASE: arq, GABARITO_RELEASES_URL: s.url, GABARITO_RELEASE_TIMEOUT_MS: '500' });
  await s.fechar();
  assert.equal(r.code, 0);
  assert.ok(r.ms <= 15_000, `saiu em ${r.ms} ms`);
  const c = lerCache(arq);
  assert.ok(c, 'tentativaEm gravado antes do GET');
  assert.equal(c.consultadoEm, null);
  assert.equal(c.ultima, null);
});

test('renovar-sem-token-ua-generico', async () => {
  const s = await servidor(json([rel('2.6.0')]));
  const arq = join(tmp(), 'c.json');
  dispararRenovacao({ env: { ...process.env, GH_TOKEN: 'x', GITHUB_TOKEN: 'y', GABARITO_CACHE_RELEASE: arq, GABARITO_RELEASES_URL: s.url } });
  assert.ok(await esperar(() => lerCache(arq)?.ultima === '2.6.0'), 'filho gravou o cache');
  await s.fechar();
  assert.equal(s.pedidos.length, 1);
  const h = s.pedidos[0].headers;
  assert.equal(h.authorization, undefined);
  assert.equal(h.cookie, undefined);
  assert.equal(h['user-agent'], 'gabarito-mestre-aviso-update');
  assert.equal(h.accept, 'application/vnd.github+json');
  assert.equal(s.pedidos[0].url, '/repos/o/r/releases?per_page=100');
});

test('renovar-lock-um-get', async () => {
  const s = await servidor(json([rel('2.6.0')]));
  const arq = join(tmp(), 'c.json');
  const env = { GABARITO_CACHE_RELEASE: arq, GABARITO_RELEASES_URL: s.url };
  await Promise.all([rodarRenovar(env), rodarRenovar(env)]);
  await s.fechar();
  assert.ok(s.pedidos.length >= 1 && s.pedidos.length <= 2, `GETs: ${s.pedidos.length}`);
  assert.equal(lerCache(arq).ultima, '2.6.0');
});

test('disparo-env-minimo-destacado', () => {
  const chamadas = [];
  let unref = 0;
  const spawner = (cmd, args, opts) => { chamadas.push({ cmd, args, opts }); return { unref: () => { unref++; }, on: () => {} }; };
  dispararRenovacao({ spawner, env: { PATH: '/bin', HOME: '/h', XDG_CACHE_HOME: '/x', GABARITO_CACHE_RELEASE: '/c', GABARITO_RELEASES_URL: 'http://127.0.0.1:9/r', GABARITO_RELEASE_TIMEOUT_MS: '500', GH_TOKEN: 't', GITHUB_TOKEN: 't', CLAUDE_CONFIG_DIR: '/cfg', SEGREDO: 's' } });
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].cmd, process.execPath);
  assert.deepEqual(chamadas[0].args, [SCRIPT, '--renovar']);
  assert.equal(chamadas[0].opts.detached, true);
  assert.equal(chamadas[0].opts.stdio, 'ignore');
  assert.equal(unref, 1);
  assert.deepEqual(Object.keys(chamadas[0].opts.env).sort(), ['GABARITO_CACHE_RELEASE', 'GABARITO_RELEASES_URL', 'GABARITO_RELEASE_TIMEOUT_MS', 'HOME', 'PATH', 'XDG_CACHE_HOME']);
  // timeout só vale com URL de loopback
  dispararRenovacao({ spawner, env: { PATH: '/bin', GABARITO_RELEASE_TIMEOUT_MS: '500' } });
  assert.equal('GABARITO_RELEASE_TIMEOUT_MS' in chamadas[1].opts.env, false);
  // exceção engolida
  assert.doesNotThrow(() => dispararRenovacao({ spawner: () => { throw new Error('boom'); }, env: {} }));
});

test('pai-nao-espera-o-filho', async () => {
  const s = await servidor(() => { /* mudo: o filho fica 10 s */ });
  const arq = join(tmp(), 'c.json');
  const codigo = `import(${JSON.stringify(pathToFileURL(SCRIPT).href)}).then((m) => { m.dispararRenovacao({ env: process.env }); });`;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', codigo], {
    encoding: 'utf8', timeout: 8000,
    env: { PATH: process.env.PATH, GABARITO_CACHE_RELEASE: arq, GABARITO_RELEASES_URL: s.url },
  });
  const ms = Date.now() - t0;
  assert.equal(r.status, 0);
  assert.ok(ms < 3000, `o pai esperou o filho (${ms} ms)`);
  assert.ok(await esperar(() => lerCache(arq) !== null), 'o filho segue vivo e grava tentativaEm');
  await s.fechar(); // derruba a conexão: o filho sai sozinho
});

// ───────────────────────────── semver e comando

test('semver-numerico-e-prerelease-atras-da-final', () => {
  assert.equal(compararSemver('2.10.0', '2.9.0'), 1);
  assert.equal(compararSemver('2.9.0', '2.10.0'), -1);
  assert.equal(compararSemver('2.6.0-alpha.1', '2.6.0'), -1);
  assert.equal(compararSemver('2.6.0', '2.6.0-alpha.1'), 1);
  assert.equal(compararSemver('2.6.0', '2.6.0'), 0);
  assert.equal(compararSemver('2.6.0-alpha.2', '2.6.0-alpha.10'), -1);
  assert.equal(compararSemver('2.6.0-alpha', '2.6.0-alpha.1'), -1);
  assert.equal(compararSemver('2.6.0-1', '2.6.0-alpha'), -1);
  assert.equal(compararSemver('2.6.0-alpha', '2.6.0-beta'), -1);
  assert.equal(compararSemver('lixo', '2.6.0'), 0);
});

const cfgBase = (dir, certo = true) => ({ dir, certo });
test('comando-config-dir-home', () => {
  const home = tmp('home');
  const dir = join(home, '.cfg-b');
  mkdirSync(dir);
  const r = montarComando({ chave: 'gabarito-mestre@gabarito-mestre', escopo: 'user', config: cfgBase(dir), home });
  assert.ok(r.comando.startsWith('CLAUDE_CONFIG_DIR="$HOME/.cfg-b" claude plugin update gabarito-mestre@gabarito-mestre --scope'), r.comando);
  assert.equal(r.ondeRodar, 'conta');
  assert.equal(r.configIncerta, false);
});

test('comando-config-dir-fora-home', () => {
  const home = tmp('home');
  const dir = join(tmp('fora'), 'cfg-b');
  const r = montarComando({ chave: 'gabarito-mestre@gabarito-mestre', escopo: 'project', config: cfgBase(dir), home });
  assert.equal(r.comando, `CLAUDE_CONFIG_DIR='${dir}' claude plugin update gabarito-mestre@gabarito-mestre --scope project`);
  assert.equal(r.ondeRodar, 'projeto');
});

test('comando-pasta-padrao-sem-prefixo', () => {
  const home = tmp('home');
  const r = montarComando({ chave: 'gabarito-mestre@gabarito-mestre', escopo: 'user', config: cfgBase(join(home, '.claude')), home });
  assert.equal(r.comando, 'claude plugin update gabarito-mestre@gabarito-mestre --scope user');
  assert.equal(r.configIncerta, false);
});

test('comando-config-incerta-sem-prefixo', () => {
  const home = tmp('home');
  const r = montarComando({ chave: 'gabarito-mestre@gabarito-mestre', escopo: 'user', config: cfgBase(join(home, '.claude'), false), home });
  assert.equal(r.comando, 'claude plugin update gabarito-mestre@gabarito-mestre --scope user');
  assert.equal(r.configIncerta, true);
});

test('comando-scope-sempre', () => {
  const home = tmp('home');
  for (const escopo of ['user', 'project', 'local']) {
    assert.ok(montarComando({ chave: 'a@b', escopo, config: cfgBase(join(home, '.claude')), home }).comando.endsWith(`--scope ${escopo}`));
  }
  assert.equal(montarComando({ chave: 'a@b', escopo: 'managed', config: cfgBase(join(home, '.claude')), home }), null);
  assert.equal(montarComando({ chave: 'a b; rm', escopo: 'user', config: cfgBase(join(home, '.claude')), home }), null);
});

test('caminho-com-aspas-silencio', () => {
  const home = tmp('home');
  for (const ch of ["'", '"', '$', '`', '\\', '\n']) {
    assert.equal(montarComando({ chave: 'a@b', escopo: 'user', config: cfgBase(join(tmp('fora'), `x${ch}y`)), home }), null, JSON.stringify(ch));
    assert.equal(montarComando({ chave: 'a@b', escopo: 'user', config: cfgBase(join(home, `x${ch}y`)), home }), null, `dentro da home ${JSON.stringify(ch)}`);
  }
});

// ───────────────────────────── instalação em uso

function gitInit(dir) {
  mkdirSync(dir, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}
const plug = (raiz, versao) => {
  mkdirSync(join(raiz, '.claude-plugin'), { recursive: true });
  writeFileSync(join(raiz, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: NOME, version: versao, repository: 'https://github.com/o/gabarito-mestre' }));
  return raiz;
};
const CH = 'gabarito-mestre@gabarito-mestre';
const entrada = (installPath, scope, version, projectPath) => ({ scope, installPath, version, ...(projectPath ? { projectPath } : {}) });

test('escopo-project-por-projectPath', () => {
  const r = tmp();
  const a = plug(join(r, 'v250'), '2.5.0');
  const b = plug(join(r, 'v240'), '2.4.0');
  const proj = gitInit(join(r, 'proj'));
  const installed = { plugins: { [CH]: [entrada(a, 'user', '2.5.0'), entrada(b, 'project', '2.4.0', proj)] } };
  const u = instalacaoEmUso({ installed, nome: NOME, pluginRoot: b, raizes: [proj] });
  assert.deepEqual(u, { chave: CH, escopo: 'project', projectPath: proj, versao: '2.4.0' });
});

test('escopo-user-fora-do-projeto', () => {
  const r = tmp();
  const a = plug(join(r, 'v250'), '2.5.0');
  const proj = gitInit(join(r, 'proj'));
  const outro = gitInit(join(r, 'outro'));
  const installed = { plugins: { [CH]: [entrada(a, 'project', '2.5.0', outro), entrada(a, 'user', '2.5.0')] } };
  const u = instalacaoEmUso({ installed, nome: NOME, pluginRoot: a, raizes: [proj] });
  assert.equal(u.escopo, 'user');
  assert.equal(u.projectPath, null);
  assert.equal(u.versao, '2.5.0');
});

test('escopo-project-vence-user-no-mesmo-projeto', () => {
  const r = tmp();
  const a = plug(join(r, 'v250'), '2.5.0');
  const proj = gitInit(join(r, 'proj'));
  const installed = { plugins: { [CH]: [entrada(a, 'user', '2.5.0'), entrada(a, 'project', '2.5.0', proj)] } };
  assert.equal(instalacaoEmUso({ installed, nome: NOME, pluginRoot: a, raizes: [proj] }).escopo, 'project');
});

test('escopo-local-por-projectPath', () => {
  const r = tmp();
  const a = plug(join(r, 'v250'), '2.5.0');
  const proj = gitInit(join(r, 'proj'));
  const installed = { plugins: { [CH]: [entrada(a, 'local', '2.5.0', proj)] } };
  assert.equal(instalacaoEmUso({ installed, nome: NOME, pluginRoot: a, raizes: [proj] }).escopo, 'local');
});

test('escopo-project-caminho-com-espaco-e-symlink', () => {
  const r = tmp();
  const a = plug(join(r, 'v250'), '2.5.0');
  const proj = gitInit(join(r, 'x y', 'proj'));
  const elo = join(r, 'elo');
  symlinkSync(proj, elo);
  const installed = { plugins: { [CH]: [entrada(a, 'project', '2.5.0', elo)] } };
  assert.equal(instalacaoEmUso({ installed, nome: NOME, pluginRoot: a, raizes: [proj] }).escopo, 'project');
  const viaElo = { plugins: { [CH]: [entrada(a, 'project', '2.5.0', proj)] } };
  assert.equal(instalacaoEmUso({ installed: viaElo, nome: NOME, pluginRoot: a, raizes: [elo] }).escopo, 'project');
});

test('plugin-dir-sem-entrada-silencio', () => {
  const r = tmp();
  const a = plug(join(r, 'v250'), '2.5.0');
  const dev = plug(join(r, 'dev'), '2.5.0');
  const installed = { plugins: { [CH]: [entrada(a, 'user', '2.5.0')] } };
  assert.equal(instalacaoEmUso({ installed, nome: NOME, pluginRoot: dev, raizes: [] }), null);
  assert.equal(instalacaoEmUso({ installed: { plugins: { 'outro@x': [entrada(dev, 'user', '1.0.0')] } }, nome: NOME, pluginRoot: dev, raizes: [] }), null);
});

test('managed-silencio', () => {
  const a = plug(join(tmp(), 'v250'), '2.5.0');
  assert.equal(instalacaoEmUso({ installed: { plugins: { [CH]: [entrada(a, 'managed', '2.5.0')] } }, nome: NOME, pluginRoot: a, raizes: [] }), null);
});

test('installed-forma-ruim-nao-lanca', () => {
  for (const installed of [null, undefined, 'x', {}, { plugins: null }, { plugins: { [CH]: 'x' } }, { plugins: { [CH]: [null, 5, {}] } }]) {
    assert.equal(instalacaoEmUso({ installed, nome: NOME, pluginRoot: '/nao/existe', raizes: [] }), null);
  }
});

test('raizes-worktree-inclui-checkout-principal', () => {
  const proj = gitInit(join(tmp(), 'proj'));
  const g = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: proj, encoding: 'utf8' });
  g('commit', '--allow-empty', '-q', '-m', 'x');
  const wt = join(proj, '.harness', 'worktrees', '1');
  assert.equal(g('worktree', 'add', '-q', wt, '-b', 'wt/GM-1-1').status, 0);
  const raizes = raizesDoProjeto(wt);
  assert.equal(raizes.length, 2);
  assert.ok(raizes.includes(realpathSync(wt)));
  assert.ok(raizes.includes(realpathSync(proj)));
  assert.deepEqual(raizesDoProjeto(proj), [realpathSync(proj)]);
  assert.deepEqual(raizesDoProjeto(tmp('sem-git')).length, 1);
});

test('instalacoes-atras-lista-e-exclui', () => {
  const r = tmp();
  const a = plug(join(r, 'v250'), '2.5.0');
  const b = plug(join(r, 'v240'), '2.4.0');
  const c = plug(join(r, 'v260'), '2.6.0');
  const vivo = join(r, 'projeto');
  mkdirSync(vivo);
  const installed = { plugins: { [CH]: [entrada(a, 'user', '2.5.0'), entrada(b, 'project', '2.4.0', vivo), entrada(b, 'project', '2.4.0', join(r, 'sumiu')), entrada(c, 'user', '2.6.0')], 'outro@x': [entrada(b, 'user', '1.0.0')] } };
  const todas = instalacoesAtras({ installed, nome: NOME, ultima: '2.6.0', excluirChave: 'nenhuma', excluirInstallPath: '/nada' });
  assert.deepEqual(todas.map((x) => [x.escopo, x.versao, x.existe]), [['user', '2.5.0', true], ['project', '2.4.0', true], ['project', '2.4.0', false]]);
  const sem = instalacoesAtras({ installed, nome: NOME, ultima: '2.6.0', excluirChave: CH, excluirInstallPath: a });
  assert.deepEqual(sem.map((x) => x.versao), ['2.4.0', '2.4.0']);
  const semEscopo = instalacoesAtras({ installed, nome: NOME, ultima: '2.6.0', excluirChave: CH, excluirInstallPath: b, excluirEscopo: 'project', excluirProjectPath: vivo });
  assert.deepEqual(semEscopo.map((x) => x.projectPath), [null, join(r, 'sumiu')]);
  assert.deepEqual(instalacoesAtras({ installed: null, nome: NOME, ultima: '2.6.0' }), []);
});

// ───────────────────────────── avaliarUpdate

/** Cenário completo: plugin em uso `emUso`, cache com `ultima`, instalação `escopo`. */
function cenario({ emUso = '2.5.0', ultima = '2.6.0', escopo = 'user', cacheExtra = {}, envExtra = {}, entradas, semCache = false } = {}) {
  const r = tmp();
  const home = join(r, 'home');
  const cfg = join(home, '.claude');
  mkdirSync(join(cfg, 'plugins'), { recursive: true });
  const raiz = plug(join(r, 'inst', emUso), emUso);
  const proj = gitInit(join(r, 'proj'));
  const lista = entradas ?? [entrada(raiz, escopo, emUso, escopo === 'user' ? undefined : proj)];
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { [CH]: lista } }));
  const cache = join(r, 'cache', 'c.json');
  if (!semCache) gravarCache(cache, { ultima, tag: `${NOME}--v${ultima}`, url: 'https://example.test/u', consultadoEm: iso(AGORA - 3 * H), tentativaEm: iso(AGORA - 3 * H), ...cacheExtra });
  const env = { HOME: home, GABARITO_CACHE_RELEASE: cache, GABARITO_RELEASES_URL: 'http://127.0.0.1:9/r', ...envExtra };
  return { r, home, cfg, raiz, proj, cache, env, base: { pluginRoot: raiz, cwd: proj, agora: AGORA, env } };
}
/** `homedir()` lê `process.env.HOME`; as funções do módulo usam o mesmo `homedir()` que `dirConfigClaude`. */
const comHome = (home, f) => { const a = process.env.HOME; process.env.HOME = home; try { return f(); } finally { process.env.HOME = a; } };
const avalia = (c, extra = {}) => comHome(c.home, () => avaliarUpdate({ ...c.base, ...extra }));

test('atras-user-comando-padrao', () => {
  const c = cenario();
  const a = avalia(c);
  assert.equal(a.estado, 'atras');
  assert.equal(a.emUso, '2.5.0');
  assert.equal(a.ultima, '2.6.0');
  assert.equal(a.horasCache, 3);
  assert.equal(a.chave, CH);
  assert.equal(a.escopo, 'user');
  assert.equal(a.comando, 'claude plugin update gabarito-mestre@gabarito-mestre --scope user');
  assert.equal(a.ondeRodar, 'conta');
  assert.equal(a.configIncerta, true, 'sem CLAUDE_CONFIG_DIR nem transcript: pasta não provada pelo plano B');
  assert.equal(a.installed.plugins[CH].length, 1);
});

test('atras-project-comando-com-config-dir', () => {
  const c = cenario({ escopo: 'project' });
  const cfgB = join(c.r, 'cfg-b');
  mkdirSync(cfgB);
  const a = avalia(c, { env: { ...c.env, CLAUDE_CONFIG_DIR: cfgB }, installedPlugins: JSON.parse(readFileSync(join(c.cfg, 'plugins', 'installed_plugins.json'), 'utf8')) });
  assert.equal(a.escopo, 'project');
  assert.equal(a.comando, `CLAUDE_CONFIG_DIR='${cfgB}' claude plugin update ${CH} --scope project`);
  assert.equal(a.ondeRodar, 'projeto');
  assert.equal(a.configIncerta, false);
});

test('atras-installed-pelo-config-dir-env', () => {
  const c = cenario({ escopo: 'user' });
  const a = avalia(c, { env: { ...c.env, CLAUDE_CONFIG_DIR: c.cfg } });
  assert.equal(a.estado, 'atras');
  assert.equal(a.configIncerta, false);
  assert.equal(a.comando, 'claude plugin update gabarito-mestre@gabarito-mestre --scope user', 'config igual ao padrão: sem prefixo');
});

test('semver-prerelease-nao-atras', () => {
  const c = cenario({ emUso: '2.6.0-alpha.1', ultima: '2.5.0' });
  assert.deepEqual(avalia(c), { estado: 'em-dia', emUso: '2.6.0-alpha.1', ultima: '2.5.0' });
});

test('avaliar-prerelease-atras-da-final-e-numerico', () => {
  assert.equal(avalia(cenario({ emUso: '2.6.0-alpha.1', ultima: '2.6.0' })).estado, 'atras');
  assert.equal(avalia(cenario({ emUso: '2.10.0', ultima: '2.9.0' })).estado, 'em-dia');
  assert.equal(avalia(cenario({ emUso: '2.9.0', ultima: '2.10.0' })).estado, 'atras');
});

test('igual-ou-a-frente-silencio', () => {
  assert.equal(avalia(cenario({ emUso: '2.6.0', ultima: '2.6.0' })).estado, 'em-dia');
  assert.equal(avalia(cenario({ emUso: '2.7.0', ultima: '2.6.0' })).estado, 'em-dia');
});

test('interruptor-desligado-vence-ci', () => {
  const c = cenario();
  assert.deepEqual(avalia(c, { env: { ...c.env, GABARITO_AVISO_UPDATE: '0', CI: 'true' } }), { estado: 'nao-conferido', motivo: 'aviso desligado' });
  assert.deepEqual(avalia(c, { env: { ...c.env, CI: 'true' } }), { estado: 'nao-conferido', motivo: 'CI' });
  assert.equal(avalia(c, { env: { ...c.env, GABARITO_AVISO_UPDATE: '1' } }).estado, 'atras');
});

test('motivos-de-silencio', () => {
  const c = cenario();
  const mot = (extra) => avalia(c, extra).motivo;
  assert.equal(mot({ pluginRoot: join(c.r, 'nao-existe') }), 'sem plugin.json');
  const ruim = plug(join(c.r, 'ruim'), 'abc');
  assert.equal(mot({ pluginRoot: ruim }), 'versão ilegível');
  assert.equal(mot({ env: { ...c.env, GABARITO_CACHE_RELEASE: join(c.r, 'sem-cache.json') } }), 'sem cache de release');
  const semValida = cenario({ ultima: null });
  assert.equal(avalia(semValida).motivo, 'sem release válida');
});

test('cache-corrompido-vale-ausente', () => {
  const c = cenario();
  writeFileSync(c.cache, '{xx');
  assert.equal(avalia(c).motivo, 'sem cache de release');
});

test('cache-futuro-vale-ausente', () => {
  const c = cenario({ cacheExtra: { consultadoEm: iso(AGORA + 5 * H), ultima: '9.9.9' } });
  assert.equal(avalia(c).motivo, 'sem cache de release');
});

test('cache-formato-desconhecido-vale-ausente', () => {
  const c = cenario();
  writeFileSync(c.cache, JSON.stringify({ formato: 2, ultima: '9.9.9', tag: null, url: null, consultadoEm: iso(AGORA), tentativaEm: iso(AGORA) }));
  assert.equal(avalia(c).motivo, 'sem cache de release');
});

test('ci-nao-renova', () => {
  const c = cenario({ cacheExtra: { consultadoEm: iso(AGORA - 50 * H), tentativaEm: iso(AGORA - 50 * H) } });
  let n = 0;
  avalia(c, { renovar: true, spawner: () => { n++; return {}; }, env: { ...c.env, CI: 'true' } });
  assert.equal(n, 0);
});

test('aviso-desligado-nao-renova', () => {
  const c = cenario({ cacheExtra: { consultadoEm: iso(AGORA - 50 * H), tentativaEm: iso(AGORA - 50 * H) } });
  let n = 0;
  avalia(c, { renovar: true, spawner: () => { n++; return {}; }, env: { ...c.env, GABARITO_AVISO_UPDATE: '0' } });
  assert.equal(n, 0);
});

test('vencido-dispara-1-vez-e-segue-avaliando', () => {
  const c = cenario({ cacheExtra: { consultadoEm: iso(AGORA - 50 * H), tentativaEm: iso(AGORA - 50 * H) } });
  let n = 0;
  const a = avalia(c, { renovar: true, spawner: () => { n++; return { unref() {}, on() {} }; } });
  assert.equal(n, 1);
  assert.equal(a.estado, 'atras', 'cache vencido mas legível segue avaliando');
  assert.equal(a.horasCache, 50);
});

test('fresco-ou-sem-renovar-nao-dispara', () => {
  const c = cenario();
  let n = 0;
  const spawner = () => { n++; return {}; };
  avalia(c, { renovar: true, spawner });
  const vencido = cenario({ cacheExtra: { consultadoEm: iso(AGORA - 50 * H), tentativaEm: iso(AGORA - 50 * H) } });
  avalia(vencido, { renovar: false, spawner });
  assert.equal(n, 0);
});

test('sem-cache-com-renovar-dispara', () => {
  const c = cenario({ semCache: true });
  let n = 0;
  const a = avalia(c, { renovar: true, spawner: () => { n++; return {}; } });
  assert.equal(n, 1);
  assert.equal(a.motivo, 'sem cache de release');
});

test('url-fora-da-forma-nao-dispara', () => {
  const c = cenario({ semCache: true });
  let n = 0;
  avalia(c, { renovar: true, spawner: () => { n++; return {}; }, env: { ...c.env, GABARITO_RELEASES_URL: 'http://example.com/r' } });
  assert.equal(n, 0);
});

test('installed-ilegivel-silencio', () => {
  const c = cenario();
  writeFileSync(join(c.cfg, 'plugins', 'installed_plugins.json'), '{nao json');
  assert.equal(avalia(c).motivo, 'instalação não identificada');
  writeFileSync(join(c.cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { [CH]: 'nao-lista' } }));
  assert.equal(avalia(c).motivo, 'instalação não identificada');
  writeFileSync(join(c.cfg, 'plugins', 'installed_plugins.json'), '{}');
  assert.equal(avalia(c).motivo, 'instalação não identificada');
  assert.equal(avalia(c, { env: { ...c.env, GABARITO_INSTALLED_PLUGINS: join(c.r, 'ausente.json') } }).motivo, 'instalação não identificada');
});

test('managed-e-plugin-dir-silencio-na-avaliacao', () => {
  const c = cenario({ entradas: null });
  const outra = plug(join(c.r, 'outra'), '2.5.0');
  assert.equal(avalia(c, { pluginRoot: outra }).motivo, 'instalação não identificada');
  const m = cenario({ escopo: 'user' });
  writeFileSync(join(m.cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { [CH]: [entrada(m.raiz, 'managed', '2.5.0')] } }));
  assert.equal(avalia(m).motivo, 'instalação não identificada');
});

test('caminho-com-aspas-silencio-na-avaliacao', () => {
  const c = cenario();
  const ruim = join(c.r, "cfg'b");
  mkdirSync(ruim);
  const a = avalia(c, { env: { ...c.env, CLAUDE_CONFIG_DIR: ruim }, installedPlugins: JSON.parse(readFileSync(join(c.cfg, 'plugins', 'installed_plugins.json'), 'utf8')) });
  assert.equal(a.estado, 'nao-conferido');
});

test('nunca-lanca', () => {
  assert.equal(avaliarUpdate().estado, 'nao-conferido');
  assert.equal(avaliarUpdate({ pluginRoot: 5, cwd: {}, env: null }).estado, 'nao-conferido');
});

test('renovar-real-ate-comando', async () => {
  const s = await servidor(json([rel('2.5.0'), rel('2.6.0'), rel('2.7.0-rc.1', { prerelease: true })]));
  const c = cenario({ semCache: true });
  const cfgB = join(c.r, 'cfg-b');
  const r = await rodarRenovar({ GABARITO_CACHE_RELEASE: c.cache, GABARITO_RELEASES_URL: s.url });
  await s.fechar();
  assert.equal(r.code, 0);
  assert.equal(lerCache(c.cache).ultima, '2.6.0');
  const a = avalia(c, { env: { ...c.env, CLAUDE_CONFIG_DIR: cfgB }, installedPlugins: JSON.parse(readFileSync(join(c.cfg, 'plugins', 'installed_plugins.json'), 'utf8')), agora: Date.now() });
  assert.equal(a.estado, 'atras');
  assert.equal(a.comando, `CLAUDE_CONFIG_DIR='${cfgB}' claude plugin update ${CH} --scope user`);
});
