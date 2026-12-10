/**
 * GM-24 T3 (REQ-UPD-3): a linha de "plugin atrás da release" no cartão de sessão e na systemMessage.
 * Servidores `node:http` em 127.0.0.1 no próprio teste; cache em tmp; `CI` apagado do env do filho (n2).
 */
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cortarCartao, coletar, montarCartao, LINHA_SEM_ONBOARDING } from '../scripts/cartao-sessao.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(aqui, '..', 'scripts', 'cartao-sessao.mjs');
const PLUGIN_REAL = realpathSync(join(aqui, '..', '..'));
const HOOK_SH = join(PLUGIN_REAL, 'hooks', 'session-card.sh');
const AGORA = '2026-09-24T12:00:00Z';
const AGORA_MS = Date.parse(AGORA);
const CHAVE = 'gabarito-mestre@gabarito-mestre';
const CMD_USER = `claude plugin update ${CHAVE} --scope user`;

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t.dev', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t.dev', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (dir, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', env: GIT_ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), p)));
const CONFIG = JSON.stringify({
  fluxo: { ferramenta: 'arquivos', resolvidoEm: '2026-09-20', idPadrao: '^[A-Z]+-\\d+$', ledgerDir: 'docs/ledgers', envelhecimentoDias: 3, iniciativa: { id: 'INI-1' } },
  versionamento: { resolvidoEm: '2026-09-20' },
  orquestracao: { modelo: { politica: 'mais-potente', alias: 'fable', resolvidoEm: '2026-09-01', validadeDias: 90 }, paralelismo: { simultaneos: 2, teto: 4 } },
});

/** Repo git real em tmp; `onboarding: false` ⇒ sem harness.config.json. */
function repoGit({ onboarding = true } = {}) {
  const dir = tmp('aviso-proj-');
  if (onboarding) writeFileSync(join(dir, 'harness.config.json'), CONFIG);
  git(dir, 'init', '-q');
  git(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: init');
  git(dir, 'checkout', '-q', '-b', 'feat/PBI-123-x');
  return dir;
}

/** Plugin falso (só plugin.json, sem `repository` ⇒ nenhum refresh) com a versão dada. */
function plugin(versao = '2.5.0') {
  const dir = tmp('aviso-plugin-');
  mkdirSync(join(dir, '.claude-plugin'), { recursive: true });
  writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'gabarito-mestre', version: versao }));
  return dir;
}

/** Mundo: HOME tmp, pasta de config, installed_plugins.json e cache de release. */
function mundo({ pluginRoot, versao = '2.5.0', escopo = 'user', projectPath, config, ultima = '2.6.0', semCache = false, cacheCru, horasCache = 1, instalada = true } = {}) {
  const home = tmp('aviso-home-');
  const cfg = config ?? join(home, '.claude');
  mkdirSync(join(cfg, 'plugins'), { recursive: true });
  const entrada = { scope: escopo, installPath: pluginRoot, version: versao, ...(projectPath ? { projectPath } : {}) };
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { [CHAVE]: instalada ? [entrada] : [] } }));
  mkdirSync(join(cfg, 'projects', 'p'), { recursive: true });
  writeFileSync(join(cfg, 'projects', 'p', 'x.jsonl'), '');
  const arquivoCache = join(home, 'ultima-release.json');
  if (cacheCru !== undefined) writeFileSync(arquivoCache, cacheCru);
  else if (!semCache) {
    const t = new Date(AGORA_MS - horasCache * 3_600_000).toISOString();
    writeFileSync(arquivoCache, JSON.stringify({ formato: 1, ultima, tag: ultima === null ? null : `gabarito-mestre--v${ultima}`, url: null, consultadoEm: t, tentativaEm: t }));
  }
  return { home, cfg, arquivoCache, pluginRoot, transcript: join(cfg, 'projects', 'p', 'x.jsonl') };
}

/** Env do filho: aviso LIGADO, sem `CI` (n2), HOME e cache isolados, pasta de config só se pedida. */
function envFilho(m, extra = {}) {
  const e = {
    PATH: process.env.PATH, HOME: m.home, CLAUDE_CONFIG_DIR: m.cfg === join(m.home, '.claude') ? '' : m.cfg, GABARITO_AVISO_UPDATE: '1', GABARITO_CACHE_RELEASE: m.arquivoCache,
    GABARITO_CAP_CORES: '8', GABARITO_CAP_LOAD1: '1', GABARITO_CAP_MEM_MB: '8192', GABARITO_CAP_DISCO_GB: '50', GABARITO_CAP_PESADOS: '0', ...extra,
  };
  delete e.CI;
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return e;
}

/** Roda `cartao-sessao.mjs --hook` (via node); por padrão o stdin leva `transcript_path` da pasta de config (plano B: conta provada, `certo: true`) e devolve as duas vias. */
function hook(dir, m, { entrada = { transcript_path: m.transcript }, env = {}, agora = AGORA } = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, '--hook', '--root', dir, '--plugin-root', m.pluginRoot, '--agora', agora], { cwd: dir, input: JSON.stringify(entrada), encoding: 'utf8', env: envFilho(m, env), timeout: 20_000 });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  const ctx = j.hookSpecificOutput.additionalContext;
  return { ctx, linhas: ctx.split('\n'), msg: j.systemMessage, msgLinhas: j.systemMessage.split('\n'), stderr: r.stderr };
}
const harness = (linhas) => linhas.find((l) => l.startsWith('Harness:'));

describe('REQ-UPD-3 — cartão e mensagem', () => {
  test('cartao-aviso-user', () => {
    const p = plugin();
    const m = mundo({ pluginRoot: p });
    const r = hook(repoGit(), m);
    assert.equal(harness(r.linhas), `Harness: instalado ? · plugin 2.5.0 atrás da 2.6.0 — rode: ${CMD_USER}`);
    assert.equal(r.msgLinhas.length, 3);
    assert.equal(r.msgLinhas[2], `Plugin 2.5.0 atrás da 2.6.0 · rode: ${CMD_USER}`);
  });

  test('reproduz-com-ci-no-pai (n2): CI=true no processo do teste não vaza para o filho', () => {
    const antes = process.env.CI;
    process.env.CI = 'true';
    try {
      const m = mundo({ pluginRoot: plugin() });
      const r = hook(repoGit(), m);
      assert.equal(harness(r.linhas), `Harness: instalado ? · plugin 2.5.0 atrás da 2.6.0 — rode: ${CMD_USER}`);
    } finally {
      if (antes === undefined) delete process.env.CI; else process.env.CI = antes;
    }
  });

  test('cartao-aviso-project-neste-projeto', () => {
    const dir = repoGit();
    const m = mundo({ pluginRoot: plugin(), escopo: 'project', projectPath: dir });
    const r = hook(dir, m);
    const cmd = `claude plugin update ${CHAVE} --scope project`;
    assert.equal(harness(r.linhas), `Harness: instalado ? · plugin 2.5.0 atrás da 2.6.0 — rode neste projeto: ${cmd}`);
    assert.equal(r.msgLinhas[2], `Plugin 2.5.0 atrás da 2.6.0 · rode neste projeto: ${cmd}`);
  });

  test('cartao-aviso-config-incerta-diz-pasta-em-uso', () => {
    // sem CLAUDE_CONFIG_DIR nem transcript: a conta é desconhecida (certo: false), o comando não leva prefixo
    const m = mundo({ pluginRoot: plugin() });
    const r = hook(repoGit(), m, { entrada: {} });
    assert.match(harness(r.linhas), /— rode na pasta de config em uso: claude plugin update/);
    assert.equal(r.msgLinhas[2], `Plugin 2.5.0 atrás da 2.6.0 · rode na pasta de config em uso: ${CMD_USER}`);
  });

  test('cartao-aviso-project-e-config-incerta', () => {
    const dir = repoGit();
    const m = mundo({ pluginRoot: plugin(), escopo: 'project', projectPath: dir });
    const r = hook(dir, m, { entrada: {} });
    assert.match(harness(r.linhas), /— rode neste projeto, na pasta de config em uso: claude plugin update/);
  });

  test('cartao-aviso-sem-onboarding', () => {
    const m = mundo({ pluginRoot: plugin() });
    const r = hook(repoGit({ onboarding: false }), m);
    assert.equal(r.ctx, LINHA_SEM_ONBOARDING);
    assert.equal(r.msgLinhas[0], 'GABARITO · harness sem onboarding');
    assert.equal(r.msgLinhas[2], `Plugin 2.5.0 atrás da 2.6.0 · rode: ${CMD_USER}`);
  });

  test('mensagem-aviso-160-cai-para-cartao', () => {
    const base = tmp('aviso-cfg-');
    const config = join(base, 'x'.repeat(90), 'y'.repeat(90));
    const p = plugin();
    const m = mundo({ pluginRoot: p, config });
    const comando = `CLAUDE_CONFIG_DIR='${config}' ${CMD_USER}`;
    const r = hook(repoGit(), m);
    assert.ok(`Plugin 2.5.0 atrás da 2.6.0 · rode: ${comando}`.length > 160);
    assert.equal(r.msgLinhas[2], 'Plugin 2.5.0 atrás da 2.6.0 · comando no cartão da sessão');
    assert.equal(harness(r.linhas), `Harness: instalado ? · plugin 2.5.0 atrás da 2.6.0 — rode: ${comando}`);
    const s = hook(repoGit({ onboarding: false }), m);
    assert.deepEqual(s.linhas, [LINHA_SEM_ONBOARDING, `GABARITO: plugin 2.5.0 atrás da 2.6.0 — rode: ${comando}`]);
    assert.equal(s.msgLinhas[2], 'Plugin 2.5.0 atrás da 2.6.0 · comando no cartão da sessão');
  });

  test('harness-aviso-e-instalar-atualizar-juntos (m6)', () => {
    const dir = repoGit();
    mkdirSync(join(dir, 'tools', 'gabarito-gates'), { recursive: true });
    writeFileSync(join(dir, 'tools', 'gabarito-gates', 'package.json'), JSON.stringify({ version: '2.4.0' }));
    const r = hook(dir, mundo({ pluginRoot: plugin() }));
    assert.equal(harness(r.linhas), `Harness: instalado 2.4.0 · plugin 2.5.0 atrás da 2.6.0 — rode: ${CMD_USER} · rode instalar.sh --atualizar`);
  });

  test('aviso-em-worktree-acha-project (m12)', () => {
    const dir = repoGit();
    const wt = join(dir, '.harness', 'worktrees', '1');
    mkdirSync(dirname(wt), { recursive: true });
    git(dir, 'worktree', 'add', '-q', '-b', 'wt/PBI-123-1', wt);
    const m = mundo({ pluginRoot: plugin(), escopo: 'project', projectPath: dir });
    const r = hook(wt, m);
    assert.match(harness(r.linhas), /— rode neste projeto: claude plugin update gabarito-mestre@gabarito-mestre --scope project$/);
  });

  test('cartao-vencido-dispara-sem-esperar', () => {
    const p = plugin();
    writeFileSync(join(p, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'gabarito-mestre', version: '2.5.0', repository: 'https://github.com/o/r' }));
    const m = mundo({ pluginRoot: p, horasCache: 30 });
    const chamadas = [];
    const spawner = (...a) => { chamadas.push(a); return { on() {}, unref() {} }; };
    const guardado = {};
    const set = { HOME: m.home, CLAUDE_CONFIG_DIR: '', GABARITO_AVISO_UPDATE: '1', GABARITO_CACHE_RELEASE: m.arquivoCache, GABARITO_RELEASES_URL: 'http://127.0.0.1:9/r' };
    for (const [k, v] of Object.entries(set)) { guardado[k] = process.env[k]; process.env[k] = v; }
    const antesCI = process.env.CI;
    delete process.env.CI;
    try {
      const t0 = Date.now();
      const ctx = coletar(repoGit(), p, { agora: AGORA, spawner });
      assert.ok(Date.now() - t0 < 5000);
      assert.equal(chamadas.length, 1);
      assert.deepEqual(chamadas[0][1].slice(1), ['--renovar']);
      assert.equal(ctx.aviso.ultima, '2.6.0');
    } finally {
      for (const [k, v] of Object.entries(guardado)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      if (antesCI !== undefined) process.env.CI = antesCI;
    }
  });

  describe('cartao-sem-aviso-igual: toda causa de silêncio deixa o cartão e a mensagem byte a byte iguais', () => {
    const casos = {
      'cache ausente': { mundo: { semCache: true } },
      'cache corrompido': { mundo: { cacheCru: '{nao-json' } },
      'ultima null': { mundo: { ultima: null } },
      'versão igual': { mundo: { ultima: '2.5.0' } },
      'aviso desligado': { env: { GABARITO_AVISO_UPDATE: '0' } },
      'CI=1': { env: { CI: '1' } },
      'instalação não identificada': { mundo: { instalada: false } },
    };
    for (const [nome, c] of Object.entries(casos)) {
      test(nome, () => {
        const dir = repoGit();
        const p = plugin();
        const base = hook(dir, mundo({ pluginRoot: p, semCache: true }), { env: { GABARITO_AVISO_UPDATE: '0' } });
        const m = mundo({ pluginRoot: p, ...(c.mundo ?? {}) });
        const env = { ...(c.env ?? {}) };
        // CI é passado ao filho de propósito neste caso: envFilho o apaga antes, então reinjeta depois
        const r = spawnSync(process.execPath, [SCRIPT, '--hook', '--root', dir, '--plugin-root', p, '--agora', AGORA], { cwd: dir, input: '{}', encoding: 'utf8', env: { ...envFilho(m, env), ...(env.CI !== undefined ? { CI: env.CI } : {}) } });
        const j = JSON.parse(r.stdout);
        assert.equal(j.hookSpecificOutput.additionalContext, base.ctx);
        assert.equal(j.systemMessage, base.msg);
        assert.doesNotMatch(j.hookSpecificOutput.additionalContext, /atrás da/);
      });
    }
  });

  test('corte-preserva-linha-harness: com 60 envelhecidos a linha Harness (com `rode`) sobrevive ao corte', () => {
    const p = plugin();
    const dir = repoGit();
    const ctxSem = coletar(dir, p, { agora: AGORA, installedPlugins: '/nao/existe.json' });
    const ctx = { ...ctxSem, aviso: { emUso: '2.5.0', ultima: '2.6.0', comando: CMD_USER, ondeRodar: 'conta', configIncerta: false }, envelhecidos: Array.from({ length: 60 }, (_, i) => ({ pbi: `PBI-${i}`, dias: 9 })) };
    const linhas = montarCartao(ctx);
    const pendentes = linhas.filter((l, i) => i > 0 && /\brode\b|gabarito-instalar|indisponível|^Envelhecidos: (?!—)/.test(l));
    const max = [linhas[0], ...pendentes].join('\n').length + 60;
    const cortado = cortarCartao(linhas, max);
    assert.ok(cortado.split('\n').some((l) => l.startsWith('Harness:') && l.includes('atrás da 2.6.0')), cortado);
    assert.doesNotMatch(cortado, /^Plugins:/m);
    // controle: sem aviso a mesma linha é só informativa e sai primeiro
    const semAviso = cortarCartao(montarCartao({ ...ctx, aviso: null }), max);
    assert.doesNotMatch(semAviso, /^Harness:/m);
  });

  test('aviso-nunca-com-segredo: caminho com token vira linha redigida nas duas vias', () => {
    const base = tmp('aviso-sec-');
    const config = join(base, `ghp_${'A1b2C3d4E5f6G7h8I9j0K1l2'}`);
    const m = mundo({ pluginRoot: plugin(), config });
    const r = hook(repoGit(), m);
    assert.doesNotMatch(r.ctx, /ghp_/);
    assert.doesNotMatch(r.msg, /ghp_/);
    assert.ok(r.msgLinhas[2] === '[linha redigida: possível segredo]' || r.msgLinhas[2] === 'Plugin 2.5.0 atrás da 2.6.0 · comando no cartão da sessão');
  });
});

// ───────────────────────────────────────────────────────────── P9 e rajada: hooks/session-card.sh real

const servidores = [];
after(() => { for (const s of servidores) { s.closeAllConnections?.(); s.close(); } });
/** Servidor loopback; `modo` 'mudo' segura a conexão, 'release' responde a lista. Conta os pedidos. */
function servidor(modo, versao = '2.6.0') {
  const s = { pedidos: 0 };
  s.http = createServer((req, res) => {
    s.pedidos++;
    if (modo === 'mudo') return;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([{ tag_name: `gabarito-mestre--v${versao}`, draft: false, prerelease: false, html_url: 'https://x/y' }]));
  });
  servidores.push(s.http);
  return new Promise((ok) => s.http.listen(0, '127.0.0.1', () => { s.url = `http://127.0.0.1:${s.http.address().port}/r`; ok(s); }));
}
const versaoReal = JSON.parse(readFileSync(join(PLUGIN_REAL, '.claude-plugin', 'plugin.json'), 'utf8')).version;
const maisUm = (v) => { const [a] = v.split('.'); return `${Number(a) + 1}.0.0`; };

/** Repo + cache do doctor válido + mundo apontando o plugin REAL do repo, cache de release vencido. */
function fixtureReal() {
  const dir = repoGit();
  mkdirSync(join(dir, '.harness'), { recursive: true });
  writeFileSync(join(dir, '.harness', 'doctor-cache.json'), JSON.stringify({ nivel: 1, declarado: 1, em: new Date(Date.now() - 3_600_000).toISOString() }));
  const home = tmp('aviso-home-');
  const cfg = join(home, 'cfg-b');
  mkdirSync(join(cfg, 'plugins'), { recursive: true });
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { [CHAVE]: [{ scope: 'user', installPath: PLUGIN_REAL, version: versaoReal }] } }));
  const arquivoCache = join(home, 'ultima-release.json');
  return { dir, home, cfg, arquivoCache };
}
function rodarHook(f, url, { entrada = '{}' } = {}) {
  const env = { ...envFilho({ home: f.home, cfg: f.cfg, arquivoCache: f.arquivoCache }), GABARITO_RELEASES_URL: url, CLAUDE_PLUGIN_ROOT: PLUGIN_REAL };
  return new Promise((ok) => {
    const t0 = Date.now();
    const filho = spawn('bash', [HOOK_SH], { cwd: f.dir, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    filho.stdout.on('data', (d) => { out += d; });
    filho.stdin.end(entrada);
    filho.on('close', (code) => ok({ code, ms: Date.now() - t0, out }));
  });
}
const msgDe = (out) => { try { return JSON.parse(out).systemMessage; } catch { return ''; } };
const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
/** pids de `aviso-update.mjs --renovar` vivos para o cache dado (só o do teste). */
function renovadoresVivos() {
  const r = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' });
  return r.stdout.split('\n').filter((l) => l.includes('aviso-update.mjs') && l.includes('--renovar')).map((l) => Number(l.trim().split(/\s+/)[0]));
}

describe('P9 — hooks/session-card.sh real', () => {
  test('servidor mudo: hook ≤ 3 s e o filho destacado some em ≤ 15 s', async () => {
    const srv = await servidor('mudo');
    const f = fixtureReal();
    const antes = new Set(renovadoresVivos());
    const r = await rodarHook(f, srv.url);
    assert.equal(r.code, 0);
    assert.ok(r.ms <= 3000, `hook levou ${r.ms} ms`);
    assert.ok(JSON.parse(r.out).hookSpecificOutput.additionalContext.length > 0);
    await dormir(500);
    assert.equal(srv.pedidos, 1);
    const meus = renovadoresVivos().filter((p) => !antes.has(p));
    assert.ok(meus.length >= 1, 'o filho --renovar nasceu');
    const limite = Date.now() + 15_000;
    while (Date.now() < limite && meus.some(vivo)) await dormir(200);
    assert.ok(!meus.some(vivo), 'o filho não sai em 15 s');
  });

  test('servidor responde: 1º hook sem a linha, cache em ≤ 5 s, 2º hook com a linha', async () => {
    const srv = await servidor('release', maisUm(versaoReal));
    const f = fixtureReal();
    const r1 = await rodarHook(f, srv.url);
    assert.equal(r1.code, 0);
    assert.doesNotMatch(r1.out, /atrás da/);
    const limite = Date.now() + 5000;
    let c = null;
    while (Date.now() < limite) {
      try { c = JSON.parse(readFileSync(f.arquivoCache, 'utf8')); if (c.ultima) break; } catch { /* ainda não */ }
      await dormir(100);
    }
    assert.equal(c?.ultima, maisUm(versaoReal));
    const r2 = await rodarHook(f, srv.url);
    assert.match(msgDe(r2.out).split('\n')[2], new RegExp(`^Plugin ${versaoReal.replace(/\./g, '\\.')} atrás da ${maisUm(versaoReal).replace(/\./g, '\\.')} · rode`));
    assert.match(JSON.parse(r2.out).hookSpecificOutput.additionalContext, /^Harness: .* atrás da /m);
  });

  test('rajada-de-cartoes-um-refresh: 3 hooks em sequência com cache vencido ⇒ ≤ 2 GETs', async () => {
    const srv = await servidor('mudo');
    const f = fixtureReal();
    const antes = new Set(renovadoresVivos());
    for (let i = 0; i < 3; i++) await rodarHook(f, srv.url, { entrada: JSON.stringify({ source: ['startup', 'clear', 'compact'][i] }) });
    await dormir(500);
    assert.ok(srv.pedidos <= 2, `pedidos: ${srv.pedidos}`);
    const meus = renovadoresVivos().filter((p) => !antes.has(p));
    const limite = Date.now() + 15_000;
    while (Date.now() < limite && meus.some(vivo)) await dormir(300);
    assert.ok(!meus.some(vivo), 'sobrou filho vivo depois de 15 s');
  });
});
