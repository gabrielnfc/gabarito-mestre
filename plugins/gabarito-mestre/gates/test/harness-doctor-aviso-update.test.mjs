/**
 * Testes do item `plugin-atras-da-release` do harness-doctor (GM-24 T4, REQ-UPD-4). Rede só em loopback; o env dos filhos nunca tem `CI`.
 *
 * MUTAÇÕES PRESCRITAS (arquivo: gates/scripts/harness-doctor.mjs; cada uma tem que derrubar o teste nomeado):
 *  MU4-a `level: 'fail'` (ou número) no item                       ⇒ `doctor-atras-nao-muda-rc`
 *  MU4-b sem cache ⇒ `found: false`                                ⇒ `doctor-sem-cache-nao-acusa`
 *  n1-b  `CI` antes do interruptor desligado (inverter a ordem)    ⇒ `doctor-desligado-e-ci-diz-desligado`
 *  MU4-c ignorar `overrides.env` (usar process.env)                ⇒ `reproduz-com-ci-no-pai` e `doctor-cache-pelo-env`
 *  MU4-d não excluir a instalação em uso da lista de outras        ⇒ `doctor-outras-instalacoes`
 *  MU4-e prefixo `CLAUDE_CONFIG_DIR` mesmo sem pasta certa         ⇒ `doctor-sem-pasta-certa-omite-prefixo`
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, CHECKS } from '../scripts/harness-doctor.mjs';
import { repo, agents, SCRIPT } from './_doctor-helpers.mjs';

const AVISO = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'aviso-update.mjs');
const RAIZ_PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ID = 'plugin-atras-da-release';
const NOME = 'gabarito-mestre';
const CHAVE = `${NOME}@${NOME}`;
const H = 3_600_000;
const tmp = (p = 'dau') => mkdtempSync(join(realpathSync(tmpdir()), `${p}-`));
const item = (out) => out.resultados.find((r) => r.id === ID);

const abertos = [];
after(() => Promise.all(abertos.map((f) => f())));

/** Mundo: plugin em uso `emUso`, cache com `ultima`, installed_plugins.json e env explícito (sem `CI`). */
function mundo({ emUso = '2.5.0', ultima = '2.6.0', consultadoHa = 3 * H, instalacoes, semCache = false, envExtra = {} } = {}) {
  const base = tmp();
  const plugin = join(base, 'plugin');
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: NOME, version: emUso, repository: 'https://github.com/o/r' }));
  const cache = join(base, 'cache', 'ultima-release.json');
  if (!semCache) {
    mkdirSync(dirname(cache), { recursive: true });
    const quando = new Date(Date.now() - consultadoHa).toISOString();
    writeFileSync(cache, JSON.stringify({ formato: 1, ultima, tag: `${NOME}--v${ultima}`, url: null, consultadoEm: quando, tentativaEm: quando }));
  }
  const installedArq = join(base, 'installed_plugins.json');
  const lista = instalacoes ?? [{ scope: 'user', installPath: plugin, version: emUso }];
  writeFileSync(installedArq, JSON.stringify({ version: 2, plugins: { [CHAVE]: lista } }));
  const env = { PATH: process.env.PATH, GABARITO_CACHE_RELEASE: cache, GABARITO_INSTALLED_PLUGINS: installedArq, ...envExtra };
  const raiz = repo({ 'AGENTS.md': agents(0) });
  return { base, plugin, cache, installedArq, env, raiz, doctor: (extra = {}) => run(raiz, { pluginRoot: plugin, env, ...extra }) };
}

test('doctor-plugin-atras', () => {
  const m = mundo();
  const r = item(m.doctor());
  assert.equal(r.found, false);
  assert.match(r.evidence, /^em uso 2\.5\.0 · última 2\.6\.0 \(cache de 3 h\)/);
  assert.match(r.fix, /claude plugin update gabarito-mestre@gabarito-mestre --scope user/);
  assert.equal(r.level, 'warn');
  assert.equal(r.rule, 'REQ-UPD-4');
  assert.equal(r.kind, 'scan');
});

test('doctor-em-dia-nao-acusa', () => {
  const m = mundo({ emUso: '2.6.0', ultima: '2.6.0' });
  const r = item(m.doctor());
  assert.equal(r.found, true);
  assert.match(r.evidence, /2\.6\.0/);
});

test('doctor-outras-instalacoes', () => {
  const base = tmp('inst');
  const p1 = join(base, 'p1'); const p2 = join(base, 'p2'); mkdirSync(p1); mkdirSync(p2);
  const m = mundo({ instalacoes: [] });
  const lista = [
    { scope: 'user', installPath: m.plugin, version: '2.5.0' },
    { scope: 'project', installPath: '/x/a', version: '2.4.0', projectPath: p1 },
    { scope: 'project', installPath: '/x/b', version: '2.4.0', projectPath: p2 },
    { scope: 'project', installPath: '/x/c', version: '2.4.0', projectPath: join(base, 'sumiu') },
    { scope: 'project', installPath: '/x/d', version: '2.6.0', projectPath: p1 },
  ];
  writeFileSync(m.installedArq, JSON.stringify({ version: 2, plugins: { [CHAVE]: lista } }));
  const r = item(m.doctor({ env: { ...m.env, CLAUDE_CONFIG_DIR: join(base, 'cfg') } }));
  assert.equal(r.found, false);
  assert.match(r.evidence, /; outras 2 instalações nesta conta atrás da 2\.6\.0: project /);
  assert.ok(r.evidence.includes(p1) && r.evidence.includes(p2), r.evidence);
  assert.ok(!r.evidence.includes('sumiu'), 'projectPath inexistente não é listado');
  assert.match(r.evidence, /; 1 com projectPath inexistente/);
  assert.ok(!/em uso 2\.5\.0.*user /.test(r.evidence), 'a instalação em uso não aparece entre as outras');
});

test('doctor-outras-instalacoes-lista-ate-3-projeto-primeiro', () => {
  const base = tmp('inst3');
  const m = mundo({ instalacoes: [] });
  const dirs = [1, 2, 3, 4].map((i) => { const d = join(base, `p${i}`); mkdirSync(d); return d; });
  const lista = [
    { scope: 'user', installPath: m.plugin, version: '2.5.0' },
    { scope: 'user', installPath: '/y/u', version: '2.0.0' },
    ...dirs.map((d, i) => ({ scope: 'project', installPath: `/y/${i}`, version: '2.4.0', projectPath: d })),
  ];
  writeFileSync(m.installedArq, JSON.stringify({ version: 2, plugins: { [CHAVE]: lista } }));
  const r = item(m.doctor({ env: { ...m.env, CLAUDE_CONFIG_DIR: join(base, 'cfg') } }));
  assert.match(r.evidence, /outras 5 instalações/);
  const trecho = r.evidence.split('atrás da 2.6.0: ')[1];
  assert.equal((trecho.match(/project /g) ?? []).length, 3, trecho);
  assert.ok(!/user /.test(trecho), 'projeto vem antes (lado conservador Q1)');
  assert.match(trecho, /…/);
});

test('doctor-sem-pasta-certa-omite-prefixo', () => {
  const base = tmp('semcfg');
  const p1 = join(base, 'p1'); mkdirSync(p1);
  const m = mundo({ instalacoes: [] });
  const lista = [
    { scope: 'user', installPath: m.plugin, version: '2.5.0' },
    { scope: 'project', installPath: '/z/a', version: '2.4.0', projectPath: p1 },
  ];
  writeFileSync(m.installedArq, JSON.stringify({ version: 2, plugins: { [CHAVE]: lista } }));
  const r = item(m.doctor());
  assert.equal(r.found, false);
  assert.ok(!r.fix.includes('CLAUDE_CONFIG_DIR'), r.fix);
  assert.match(r.fix, /na pasta de config em uso/);
  assert.doesNotMatch(r.evidence, /outras \d+ instalações/);
  assert.ok(!r.evidence.includes(p1));
});

test('doctor-com-pasta-certa-prefixa-comando', () => {
  const m = mundo();
  const cfg = join(m.base, 'cfg-x');
  const r = item(m.doctor({ env: { ...m.env, CLAUDE_CONFIG_DIR: cfg } }));
  assert.equal(r.found, false);
  assert.ok(r.fix.includes(`CLAUDE_CONFIG_DIR='${cfg}' claude plugin update`), r.fix);
});

test('reproduz-com-ci-no-pai', () => {
  const antes = process.env.CI;
  process.env.CI = 'true';
  try {
    const m = mundo();
    const r = item(m.doctor());
    assert.equal(r.found, false, JSON.stringify(r));
    assert.match(r.evidence, /^em uso 2\.5\.0/);
  } finally {
    if (antes === undefined) delete process.env.CI; else process.env.CI = antes;
  }
});

test('doctor-aviso-desligado', () => {
  const m = mundo();
  chmodSync(m.cache, 0o000); // cache não é lido: sem permissão não muda nada
  try {
    const r = item(m.doctor({ env: { ...m.env, GABARITO_AVISO_UPDATE: '0' } }));
    assert.equal(r.found, true);
    assert.equal(r.evidence, 'não conferido: aviso desligado');
  } finally { chmodSync(m.cache, 0o644); }
});

test('doctor-desligado-e-ci-diz-desligado', () => {
  const m = mundo();
  const r = item(m.doctor({ env: { ...m.env, GABARITO_AVISO_UPDATE: '0', CI: 'true' } }));
  assert.equal(r.evidence, 'não conferido: aviso desligado');
});

test('doctor-ci-nao-confere', () => {
  const m = mundo();
  const r = item(m.doctor({ env: { ...m.env, CI: 'true' } }));
  assert.equal(r.found, true);
  assert.equal(r.evidence, 'não conferido: CI');
  const vazio = item(m.doctor({ env: { ...m.env, CI: '' } }));
  assert.equal(vazio.found, false, 'CI vazio = não definido');
});

test('doctor-cache-pelo-env', () => {
  const m = mundo({ ultima: '2.6.0' });
  const outro = join(m.base, 'outro-cache.json');
  const quando = new Date().toISOString();
  writeFileSync(outro, JSON.stringify({ formato: 1, ultima: '3.0.0', tag: null, url: null, consultadoEm: quando, tentativaEm: quando }));
  const r = item(m.doctor({ env: { ...m.env, GABARITO_CACHE_RELEASE: outro } }));
  assert.match(r.evidence, /última 3\.0\.0/);
  const r2 = item(m.doctor());
  assert.match(r2.evidence, /última 2\.6\.0/);
});

test('doctor-sem-cache-nao-acusa', () => {
  const m = mundo({ semCache: true });
  const r = item(m.doctor());
  assert.equal(r.found, true);
  assert.equal(r.evidence, 'não conferido: sem cache de release');
});

test('doctor-copia-tools-nao-acusa', () => {
  const m = mundo();
  const r = item(m.doctor({ pluginRoot: join(m.base, 'sem-plugin') }));
  assert.equal(r.found, true);
  assert.equal(r.evidence, 'não conferido: sem plugin.json');
});

test('doctor-installed-ilegivel', () => {
  const m = mundo();
  writeFileSync(m.installedArq, '{ não é json');
  const r = item(m.doctor());
  assert.equal(r.found, true);
  assert.equal(r.evidence, 'não conferido: instalação não identificada');
  writeFileSync(m.installedArq, JSON.stringify({ plugins: { [CHAVE]: 'x' } }));
  assert.equal(item(m.doctor()).found, true);
  writeFileSync(m.installedArq, 'null');
  assert.equal(item(m.doctor()).found, true);
});

test('doctor-atras-nao-muda-rc', () => {
  const atras = mundo();
  const emDia = mundo({ emUso: '2.6.0' });
  const a = atras.doctor();
  const b = emDia.doctor();
  assert.equal(item(a).found, false);
  assert.equal(item(b).found, true);
  assert.equal(a.alcancado, b.alcancado);
  assert.equal(a.mentindo, b.mentindo);
  assert.equal(item(a).level, 'warn');
  const comAviso = spawnSync(process.execPath, [SCRIPT], { cwd: atras.raiz, env: atras.env, encoding: 'utf8' });
  const semAviso = spawnSync(process.execPath, [SCRIPT], { cwd: atras.raiz, env: { ...atras.env, GABARITO_AVISO_UPDATE: '0' }, encoding: 'utf8' });
  assert.equal(comAviso.status, semAviso.status);
});

test('doctor-fix-estatico-sem-comando-para-colar', () => {
  const c = CHECKS.find((x) => x.id === ID);
  assert.ok(c, 'item registrado em CHECKS');
  for (const t of [c.label, c.fix]) assert.doesNotMatch(t, /\.mjs|node |--set/);
  assert.match(c.fix, /claude plugin update/);
  assert.match(c.fix, /é aviso/);
});

test('doctor-fix-dinamico-sem-comando-para-colar', () => {
  const r = item(mundo().doctor());
  assert.doesNotMatch(r.fix, /\.mjs|node |--set/);
  assert.doesNotMatch(r.evidence, /\.mjs|node |--set/);
});

test('doctor-nao-abre-rede', async () => {
  let pedidos = 0;
  const s = createServer((_q, res) => { pedidos++; res.end('[]'); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  abertos.push(() => new Promise((ok) => { s.closeAllConnections(); s.close(ok); }));
  const m = mundo({ consultadoHa: 100 * H }); // cache vencido: um refresh seria disparado se o doctor renovasse
  const env = { ...m.env, GABARITO_RELEASES_URL: `http://127.0.0.1:${s.address().port}/repos/o/r/releases?per_page=100` };
  const p = spawnSync(process.execPath, [SCRIPT, '--json'], { cwd: m.raiz, env: { ...env, GABARITO_CACHE_RELEASE: m.cache }, encoding: 'utf8' });
  assert.equal(p.status === 0 || p.status === 1, true, p.stderr);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(pedidos, 0);
});

test('doctor-json-sobre-renovar-real (P9)', async () => {
  const base = tmp('p9');
  let corpo = JSON.stringify([{ tag_name: `${NOME}--v99.0.0`, html_url: 'https://example.test/99', draft: false, prerelease: false }]);
  const s = createServer((_q, res) => { res.setHeader('content-type', 'application/json'); res.end(corpo); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  abertos.push(() => new Promise((ok) => { s.closeAllConnections(); s.close(ok); }));
  const cache = join(base, 'c', 'ultima-release.json');
  const url = `http://127.0.0.1:${s.address().port}/repos/o/r/releases?per_page=100`;
  const rc = await new Promise((ok) => {
    const p = spawn(process.execPath, [AVISO, '--renovar'], { env: { PATH: process.env.PATH, GABARITO_CACHE_RELEASE: cache, GABARITO_RELEASES_URL: url }, stdio: 'ignore' });
    p.on('close', ok);
  });
  assert.equal(rc, 0);
  const cfg = join(base, 'cfg-b');
  mkdirSync(join(cfg, 'plugins'), { recursive: true });
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { [CHAVE]: [{ scope: 'user', installPath: realpathSync(RAIZ_PLUGIN), version: '2.5.0' }] } }));
  const raiz = repo({ 'AGENTS.md': agents(0) });
  const p = spawnSync(process.execPath, [SCRIPT, '--json'], { cwd: raiz, env: { PATH: process.env.PATH, GABARITO_CACHE_RELEASE: cache, CLAUDE_CONFIG_DIR: cfg }, encoding: 'utf8' });
  const out = JSON.parse(p.stdout);
  const r = out.resultados.find((x) => x.id === ID);
  assert.equal(r.found, false, JSON.stringify(r));
  assert.match(r.evidence, /última 99\.0\.0/);
  assert.match(r.fix, /claude plugin update gabarito-mestre@gabarito-mestre --scope user/);
});

test('doctor-erro-de-carga-nao-vira-ausente', () => {
  // cópia do doctor com aviso-update.mjs quebrado (SyntaxError): rótulo próprio, nunca "ausente"
  const plug = tmp('copia');
  const orig = dirname(SCRIPT);
  mkdirSync(join(plug, 'scripts'), { recursive: true });
  mkdirSync(join(plug, 'lib'), { recursive: true });
  for (const f of ['harness-doctor.mjs', 'versionamento-check.mjs', 'db-template.mjs']) copyFileSync(join(orig, f), join(plug, 'scripts', f));
  for (const f of ['cli', 'config', 'git', 'prazo-git', 'datas', 'config-claude']) copyFileSync(join(orig, '..', 'lib', `${f}.mjs`), join(plug, 'lib', `${f}.mjs`));
  writeFileSync(join(plug, 'scripts', 'aviso-update.mjs'), 'export const x = ;\n');
  const r = spawnSync(process.execPath, [join(plug, 'scripts', 'harness-doctor.mjs'), '--json'], { cwd: repo({ 'AGENTS.md': agents(0) }), encoding: 'utf8', timeout: 20000, env: { PATH: process.env.PATH } });
  assert.equal(r.status === 0 || r.status === 1, true, r.stderr);
  const it = JSON.parse(r.stdout).resultados.find((x) => x.id === ID);
  assert.equal(it.found, true);
  assert.equal(it.evidence, 'não conferido: ferramenta de aviso com erro: SyntaxError');
});

test('doctor-env-pluginroot-agora-so-do-override', () => {
  // chaves homônimas no harness.config.json do repo não viram override do item
  const m = mundo();
  writeFileSync(join(m.raiz, 'harness.config.json'), JSON.stringify({ env: {}, pluginRoot: join(m.base, 'nao-existe'), agora: 0 }));
  const r = item(m.doctor());
  assert.equal(r.found, false);
  assert.match(r.evidence, /^em uso 2\.5\.0 · última 2\.6\.0 \(cache de 3 h\)/);
});
