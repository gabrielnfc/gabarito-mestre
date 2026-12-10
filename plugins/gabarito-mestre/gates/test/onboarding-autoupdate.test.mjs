/**
 * GM-24 T5 (REQ-UPD-5), variante T0-L2: `onboarding-autoupdate.mjs` só INSTRUI; nenhum caminho grava settings, nem com `--sim`.
 * Tudo em mkdtemp; `pluginRoot` é o do próprio plugin, com `installed_plugins.json` de fixture apontando para ele.
 * Costura (P9): `autoupdate-cli-relido` atravessa onboarding.mjs → onboarding-autoupdate.mjs.
 *
 * MUTAÇÕES: MU5-a (grava sem --sim / grava no sim) ⇒ autoupdate-sem-sim-nada-grava e autoupdate-sim-so-instrui;
 * MU5-b (sobrescreve o settings) ⇒ autoupdate-preserva-outras-chaves; n3-b (grava com certo:false) ⇒ autoupdate-config-incerta-so-instrui e autoupdate-conta-padrao-nao-grava (HOME do PROCESSO trocado: dirConfigClaude usa os.homedir()).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { ofertaAutoupdate, instruirAutoupdate } from '../scripts/onboarding-autoupdate.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const CLI = join(AQUI, '..', 'scripts', 'onboarding.mjs');
const PLUGIN_ROOT = realpathSync(join(AQUI, '..', '..'));
const limpar = [];
after(() => { for (const d of limpar) rmSync(d, { recursive: true, force: true }); });
const dir = (p) => { const d = realpathSync(mkdtempSync(join(tmpdir(), p))); limpar.push(d); return d; };

function cenario({ instalado = true, settings } = {}) {
  const raiz = dir('gm-au-raiz-');
  const cfg = dir('gm-au-cfg-');
  mkdirSync(join(cfg, 'plugins'), { recursive: true });
  const plugins = instalado ? { 'gabarito-mestre@gabarito-mestre': [{ scope: 'user', installPath: PLUGIN_ROOT, version: '1.0.0' }] } : {};
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins }));
  if (settings !== undefined) writeFileSync(join(cfg, 'settings.json'), settings);
  return { raiz, cfg, env: { CLAUDE_CONFIG_DIR: cfg } };
}
const comHome = (home, f) => { const a = process.env.HOME; process.env.HOME = home; try { return f(); } finally { process.env.HOME = a; } };
const lerSettings = (cfg) => { try { return readFileSync(join(cfg, 'settings.json'), 'utf8'); } catch { return null; } };
const opts = (c) => ({ env: c.env, pluginRoot: PLUGIN_ROOT });
const LIGADO = JSON.stringify({ extraKnownMarketplaces: { 'gabarito-mestre': { autoUpdate: true } } });

test('autoupdate-oferta-desligado: sem a chave oferece, padrão "não, obrigado" em 1º, settings intacto', () => {
  const c = cenario({ settings: '{"theme":"dark"}\n' });
  const r = ofertaAutoupdate(c.raiz, opts(c));
  assert.equal(r.ok, true);
  assert.equal(r.oferecer, true);
  assert.equal(r.default, 'não, obrigado');
  assert.deepEqual(r.opcoes, ['sim', 'não, obrigado']);
  assert.equal(r.texto, 'Quer que o Claude Code atualize o gabarito-mestre sozinho? Ele atualiza a instalação da conta; as instalações de projeto seguem pelo aviso do cartão. Eu não mexo nas suas configurações: só mostro a linha para você ligar.');
  assert.equal(lerSettings(c.cfg), '{"theme":"dark"}\n');
});

test('autoupdate-sim-so-instrui: o sim devolve a instrução e settings fica intacto byte a byte', () => {
  const c = cenario({ settings: '{\n  "theme": "dark"\n}\n' });
  const r = instruirAutoupdate(c.raiz, opts(c));
  assert.equal(r.ok, true);
  assert.equal(r.gravado, false);
  assert.match(r.frase, /extraKnownMarketplaces\.gabarito-mestre\.autoUpdate: true/);
  assert.match(r.frase, /settings\.json da pasta de config em uso/);
  assert.match(r.frase, /repita em cada pasta de config/i);
  assert.match(r.frase, /efeito não medido/);
  assert.match(r.frase, /\/plugin[^.]*\(caminho não medido\)/);
  assert.equal(typeof r.comoVoltar, 'string');
  assert.ok(!/FORCE_AUTOUPDATE_PLUGINS/.test(r.frase + r.texto));
  assert.ok(!/--scope project/.test(r.frase));
  assert.equal(lerSettings(c.cfg), '{\n  "theme": "dark"\n}\n');
});

test('autoupdate-ja-ligado-nao-oferece', () => {
  const c = cenario({ settings: LIGADO });
  const r = ofertaAutoupdate(c.raiz, opts(c));
  assert.equal(r.oferecer, false);
  assert.equal(r.motivo, 'ja_ligado');
  assert.equal(lerSettings(c.cfg), LIGADO);
});

test('autoupdate-instalacao-nao-identificada-nao-oferece', () => {
  const c = cenario({ instalado: false });
  const r = ofertaAutoupdate(c.raiz, opts(c));
  assert.equal(r.oferecer, false);
  assert.equal(r.motivo, 'instalacao_nao_identificada');
});

test('autoupdate-sem-sim-nada-grava: a oferta nunca cria nem muda settings', () => {
  const c = cenario();
  ofertaAutoupdate(c.raiz, opts(c));
  assert.equal(lerSettings(c.cfg), null);
  assert.deepEqual(readdirSync(c.cfg).sort(), ['plugins']);
});

test('autoupdate-settings-invalido-nada-grava: ilegível ainda instrui e não toca o arquivo', () => {
  const c = cenario({ settings: '{ // comentário\n}' });
  assert.equal(ofertaAutoupdate(c.raiz, opts(c)).oferecer, true);
  assert.equal(instruirAutoupdate(c.raiz, opts(c)).gravado, false);
  assert.equal(lerSettings(c.cfg), '{ // comentário\n}');
});

test('autoupdate-preserva-outras-chaves: o sim não toca chaves existentes (nem a do marketplace)', () => {
  const orig = JSON.stringify({ theme: 'dark', extraKnownMarketplaces: { outro: { autoUpdate: false } } });
  const c = cenario({ settings: orig });
  instruirAutoupdate(c.raiz, opts(c));
  assert.equal(lerSettings(c.cfg), orig);
});

test('autoupdate-config-incerta-so-instrui: sem CLAUDE_CONFIG_DIR (certo:false) nada é gravado e nenhuma pasta é nomeada', () => {
  const home = dir('gm-au-home-');
  mkdirSync(join(home, '.claude', 'plugins'), { recursive: true });
  const env = { HOME: home };
  const r = comHome(home, () => instruirAutoupdate(dir('gm-au-raiz-'), { env, pluginRoot: PLUGIN_ROOT }));
  assert.equal(r.gravado, false);
  assert.ok(!r.frase.includes(home), 'não nomeia pasta específica');
  assert.deepEqual(readdirSync(join(home, '.claude')).sort(), ['plugins']);
  const rel = comHome(home, () => instruirAutoupdate(dir('gm-au-raiz-'), { env: { CLAUDE_CONFIG_DIR: 'relativo' }, pluginRoot: PLUGIN_ROOT }));
  assert.equal(rel.gravado, false);
  assert.deepEqual(readdirSync(join(home, '.claude')).sort(), ['plugins']);
});

test('autoupdate-conta-padrao-nao-grava (n3, L2): sem CLAUDE_CONFIG_DIR o sim não escreve em HOME/.claude/settings.json', () => {
  const home = dir('gm-au-home-');
  mkdirSync(join(home, '.claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'gabarito-mestre@gabarito-mestre': [{ scope: 'user', installPath: PLUGIN_ROOT }] } }));
  const r = comHome(home, () => instruirAutoupdate(dir('gm-au-raiz-'), { env: {}, pluginRoot: PLUGIN_ROOT }));
  assert.equal(r.gravado, false);
  assert.equal(lerSettings(join(home, '.claude')), null);
});

test('autoupdate-cli-relido (P9): CLI real sem --sim oferece; com --sim só instrui; settings intacto; oferta idem', () => {
  const c = cenario({ settings: '{"a":1}' });
  const env = { ...process.env, CLAUDE_CONFIG_DIR: c.cfg, GABARITO_AVISO_UPDATE: '0' };
  const rodar = (...extra) => spawnSync(process.execPath, [CLI, 'autoupdate', '--root', c.raiz, ...extra], { encoding: 'utf8', env });
  const a = rodar();
  assert.equal(a.status, 0);
  assert.equal(JSON.parse(a.stdout).oferecer, true);
  const s = rodar('--sim');
  assert.equal(s.status, 0);
  const so = JSON.parse(s.stdout);
  assert.equal(so.gravado, false);
  assert.match(so.frase, /autoUpdate: true/);
  assert.equal(lerSettings(c.cfg), '{"a":1}');
  assert.equal(JSON.parse(rodar().stdout).oferecer, true);
});

test('autoupdate-cli-uso-cita-subcomando', () => {
  const r = spawnSync(process.execPath, [CLI, 'nada'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /autoupdate --root <d> \[--sim\]/);
});
