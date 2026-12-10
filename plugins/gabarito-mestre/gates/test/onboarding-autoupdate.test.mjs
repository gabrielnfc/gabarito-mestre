/**
 * GM-25 T1 (REQ-AU-1): `ligarAutoupdate` GRAVA `extraKnownMarketplaces.<m>.autoUpdate: true` (com `source`, T0-Q1 REFUTADA).
 * HERMÉTICO no nível do processo: ANTES de importar o módulo, zera CLAUDE_CONFIG_DIR e põe HOME num mkdtemp. Todo caso que grava
 * passa `env` explícito (ou o HOME tmp) e afirma `arquivo` dentro de realpath(tmpdir()). Nunca toca a conta real.
 * Costura (P9): `autoupdate-cli-relido` atravessa onboarding.mjs → onboarding-autoupdate.mjs.
 * MUTAÇÕES: MA1-a..o e MT-a (ver plano GM-25, T1).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, lstatSync, statSync, chmodSync, existsSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const TMP = realpathSync(tmpdir());
delete process.env.CLAUDE_CONFIG_DIR;
const HOME_PROC = realpathSync(mkdtempSync(join(TMP, 'gm-au-homeproc-')));
process.env.HOME = HOME_PROC;
const { ofertaAutoupdate, ligarAutoupdate } = await import('../scripts/onboarding-autoupdate.mjs');

const AQUI = dirname(fileURLToPath(import.meta.url));
const CLI = join(AQUI, '..', 'scripts', 'onboarding.mjs');
const PLUGIN_ROOT = realpathSync(join(AQUI, '..', '..'));
const limpar = [HOME_PROC];
after(() => { for (const d of limpar) rmSync(d, { recursive: true, force: true }); });
const dir = (p) => { const d = realpathSync(mkdtempSync(join(TMP, p))); limpar.push(d); return d; };

const SOURCE = { source: 'git', url: 'https://example.invalid/m.git' };
const knownDe = (cfg, source = SOURCE) => JSON.stringify({ 'gabarito-mestre': { ...(source === null ? {} : { source }), installLocation: join(cfg, 'plugins', 'marketplaces', 'gabarito-mestre') } });

function cenario({ instalado = true, settings, known = true, source = SOURCE } = {}) {
  const raiz = dir('gm-au-raiz-');
  const cfg = join(dir('gm-au-b-'), 'cfg-b');
  mkdirSync(join(cfg, 'plugins'), { recursive: true });
  const plugins = instalado ? { 'gabarito-mestre@gabarito-mestre': [{ scope: 'user', installPath: PLUGIN_ROOT, version: '1.0.0' }] } : {};
  writeFileSync(join(cfg, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins }));
  if (known) writeFileSync(join(cfg, 'plugins', 'known_marketplaces.json'), knownDe(cfg, source));
  if (settings !== undefined) writeFileSync(join(cfg, 'settings.json'), settings);
  return { raiz, cfg, env: { CLAUDE_CONFIG_DIR: cfg }, pluginRoot: PLUGIN_ROOT };
}
const lerS = (cfg) => { try { return readFileSync(join(cfg, 'settings.json'), 'utf8'); } catch { return null; } };
const json = (cfg) => JSON.parse(lerS(cfg));
const opts = (c, extra = {}) => ({ env: c.env, pluginRoot: c.pluginRoot, ...extra });
function ligar(c, extra) {
  const r = ligarAutoupdate(c.raiz, opts(c, extra));
  if (r.arquivo) assert.ok(r.arquivo.startsWith(TMP), `arquivo fora do tmp: ${r.arquivo}`);
  return r;
}

/** Conta padrão: sem env, HOME tmp; plugin num cache sob HOME/.claude/plugins, installPath é SYMLINK para ele. */
function contaPadrao({ dentro = true, instalado = true } = {}) {
  const home = dir('gm-au-home-');
  const conta = join(home, '.claude');
  mkdirSync(join(conta, 'plugins'), { recursive: true });
  const base = dentro ? join(conta, 'plugins', 'cache', 'gabarito-mestre', 'gabarito-mestre', '2.7.0') : join(dir('gm-au-fora-'), 'fora', 'gabarito-mestre');
  mkdirSync(join(base, '.claude-plugin'), { recursive: true });
  writeFileSync(join(base, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'gabarito-mestre' }));
  const elo = join(dir('gm-au-elo-'), 'install');
  symlinkSync(base, elo);
  const plugins = instalado ? { 'gabarito-mestre@gabarito-mestre': [{ scope: 'user', installPath: elo, version: '2.7.0' }] } : {};
  writeFileSync(join(conta, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins }));
  writeFileSync(join(conta, 'plugins', 'known_marketplaces.json'), knownDe(conta));
  return { home, conta, base, raiz: dir('gm-au-raiz-') };
}
const comHome = (home, f) => { const a = process.env.HOME; process.env.HOME = home; try { return f(); } finally { process.env.HOME = a; } };

// ---------- oferta ----------
test('autoupdate-oferta-desligado: sem a chave oferece, padrão "não, obrigado", settings intacto, texto novo', () => {
  const c = cenario({ settings: '{"theme":"dark"}\n' });
  const r = ofertaAutoupdate(c.raiz, opts(c));
  assert.equal(r.ok, true);
  assert.equal(r.oferecer, true);
  assert.equal(r.default, 'não, obrigado');
  assert.deepEqual(r.opcoes, ['sim', 'não, obrigado']);
  assert.equal(r.texto, 'Quer que o Claude Code atualize o gabarito-mestre sozinho? Eu gravo 1 chave no settings.json desta pasta de config. Vale para a instalação da conta e as de projeto; a versão nova entra na sessão seguinte.');
  assert.ok(!/FORCE_AUTOUPDATE_PLUGINS/.test(r.texto));
  assert.equal(lerS(c.cfg), '{"theme":"dark"}\n');
});

test('autoupdate-ja-ligado-nao-oferece', () => {
  const c = cenario({ settings: JSON.stringify({ extraKnownMarketplaces: { 'gabarito-mestre': { autoUpdate: true } } }) });
  const r = ofertaAutoupdate(c.raiz, opts(c));
  assert.equal(r.oferecer, false);
  assert.equal(r.motivo, 'ja_ligado');
});

test('autoupdate-instalacao-nao-identificada-nao-oferece', () => {
  const r = ofertaAutoupdate(cenario({ instalado: false }).raiz, opts(cenario({ instalado: false })));
  assert.equal(r.oferecer, false);
  assert.equal(r.motivo, 'instalacao_nao_identificada');
});

test('autoupdate-false-explicito-segue-oferecendo: oferece e o texto diz "desligado de propósito"', () => {
  const orig = JSON.stringify({ extraKnownMarketplaces: { 'gabarito-mestre': { source: SOURCE, autoUpdate: false } } });
  const c = cenario({ settings: orig });
  const r = ofertaAutoupdate(c.raiz, opts(c));
  assert.equal(r.oferecer, true);
  assert.match(r.texto, /Hoje está desligado de propósito; o sim troca para ligado\.$/);
  assert.equal(lerS(c.cfg), orig);
});

test('autoupdate-sem-sim-nada-grava: a oferta nunca cria nem muda settings', () => {
  const c = cenario();
  ofertaAutoupdate(c.raiz, opts(c));
  assert.equal(lerS(c.cfg), null);
  assert.deepEqual(readdirSync(c.cfg).sort(), ['plugins']);
});

// ---------- reproduz: o sim grava ----------
test('autoupdate-sim-grava-a-chave: grava {source, autoUpdate:true} com o source do known; gravado, arquivo, chave', () => {
  const c = cenario({ settings: '{\n  "theme": "dark"\n}\n' });
  const r = ligar(c);
  assert.equal(r.ok, true);
  assert.equal(r.gravado, true);
  assert.equal(r.arquivo, join(c.cfg, 'settings.json'));
  assert.equal(r.chave, 'extraKnownMarketplaces.gabarito-mestre.autoUpdate');
  assert.equal(r.anterior, undefined);
  const s = json(c.cfg);
  assert.equal(s.extraKnownMarketplaces['gabarito-mestre'].autoUpdate, true);
  assert.deepEqual(s.extraKnownMarketplaces['gabarito-mestre'].source, SOURCE);
  assert.equal(s.theme, 'dark');
  assert.match(r.frase, /settings\.json/);
  assert.match(r.frase, /extraKnownMarketplaces\.gabarito-mestre\.autoUpdate/);
  assert.match(r.frase, /sobe em sessão interativa; entra na próxima sessão ou após \/reload-plugins/);
  assert.match(r.frase, /repita em cada pasta de config que você usa/i);
  assert.ok(!/efeito não medido/.test(r.frase));
  assert.equal(typeof r.comoVoltar, 'string');
});

test('autoupdate-sim-grava-so-autoupdate-quando-confirmado: com gravaSoAutoUpdate:true a entrada nova não leva source', () => {
  const c = cenario({ settings: '{}' });
  const r = ligar(c, { gravaSoAutoUpdate: true });
  assert.equal(r.gravado, true);
  assert.deepEqual(json(c.cfg).extraKnownMarketplaces['gabarito-mestre'], { autoUpdate: true });
});

test('autoupdate-false-explicito-so-com-sim: o sim troca false por true; anterior=false; comoVoltar manda voltar para false', () => {
  const orig = JSON.stringify({ extraKnownMarketplaces: { 'gabarito-mestre': { source: SOURCE, autoUpdate: false } } });
  const c = cenario({ settings: orig });
  const r = ligar(c);
  assert.equal(r.gravado, true);
  assert.equal(r.anterior, false);
  assert.equal(json(c.cfg).extraKnownMarketplaces['gabarito-mestre'].autoUpdate, true);
  assert.match(r.comoVoltar, /volte `autoUpdate` para false/);
});

test('autoupdate-sim-idempotente: já true ⇒ bytes e mtime iguais, gravado false, motivo ja_ligado', () => {
  const orig = JSON.stringify({ extraKnownMarketplaces: { 'gabarito-mestre': { source: SOURCE, autoUpdate: true } } });
  const c = cenario({ settings: orig });
  const m0 = statSync(join(c.cfg, 'settings.json')).mtimeMs;
  const r = ligar(c);
  assert.equal(r.gravado, false);
  assert.equal(r.motivo, 'ja_ligado');
  assert.equal(lerS(c.cfg), orig);
  assert.equal(statSync(join(c.cfg, 'settings.json')).mtimeMs, m0);
});

test('autoupdate-sim-cria-settings-ausente: sem arquivo ⇒ criado só com extraKnownMarketplaces', () => {
  const c = cenario();
  const r = ligar(c);
  assert.equal(r.gravado, true);
  assert.deepEqual(Object.keys(json(c.cfg)), ['extraKnownMarketplaces']);
  assert.equal(json(c.cfg).extraKnownMarketplaces['gabarito-mestre'].autoUpdate, true);
});

test('conta-padrao-com-instalacao-provada-grava: sem env, instalação via symlink sob HOME/.claude/plugins ⇒ grava em HOME/.claude/settings.json', () => {
  const p = contaPadrao();
  const r = comHome(p.home, () => ligar({ raiz: p.raiz, env: {}, pluginRoot: p.base }));
  assert.equal(r.gravado, true);
  assert.equal(r.arquivo, join(p.conta, 'settings.json'));
  assert.equal(JSON.parse(readFileSync(join(p.conta, 'settings.json'), 'utf8')).extraKnownMarketplaces['gabarito-mestre'].autoUpdate, true);
});

test('conta-padrao-pasta-symlink-grava: HOME/.claude é symlink para a pasta real ⇒ a prova compara realpath e grava', () => {
  const p = contaPadrao();
  const realConta = join(dir('gm-au-realconta-'), 'conta');
  renameSync(p.conta, realConta);
  symlinkSync(realConta, p.conta);
  const pluginReal = join(realConta, 'plugins', 'cache', 'gabarito-mestre', 'gabarito-mestre', '2.7.0');
  const r = comHome(p.home, () => ligar({ raiz: p.raiz, env: {}, pluginRoot: pluginReal }));
  assert.equal(r.gravado, true);
  assert.equal(JSON.parse(readFileSync(join(realConta, 'settings.json'), 'utf8')).extraKnownMarketplaces['gabarito-mestre'].autoUpdate, true);
});

test('autoupdate-sim-preserva-symlink: settings.json symlink para dotfiles segue symlink e o alvo recebe a chave', () => {
  const c = cenario();
  const alvo = join(dir('gm-au-dot-'), 'settings.json');
  writeFileSync(alvo, '{"theme":"dark"}\n');
  symlinkSync(alvo, join(c.cfg, 'settings.json'));
  const r = ligar(c);
  assert.equal(r.gravado, true);
  assert.ok(lstatSync(join(c.cfg, 'settings.json')).isSymbolicLink());
  const s = JSON.parse(readFileSync(alvo, 'utf8'));
  assert.equal(s.extraKnownMarketplaces['gabarito-mestre'].autoUpdate, true);
  assert.equal(s.theme, 'dark');
});

test('autoupdate-sim-preserva-modo: alvo 0600 segue 0600', () => {
  const c = cenario({ settings: '{}' });
  chmodSync(join(c.cfg, 'settings.json'), 0o600);
  ligar(c);
  assert.equal(statSync(join(c.cfg, 'settings.json')).mode & 0o777, 0o600);
});

test('autoupdate-como-voltar-entrada-criada: sem entrada antes ⇒ comoVoltar manda apagar a entrada', () => {
  const c = cenario({ settings: '{}' });
  const r = ligar(c);
  assert.match(r.comoVoltar, /apague `extraKnownMarketplaces\.gabarito-mestre`/);
});

test('autoupdate-como-voltar-entrada-existente: entrada sem a chave ⇒ comoVoltar manda apagar só autoUpdate', () => {
  const c = cenario({ settings: JSON.stringify({ extraKnownMarketplaces: { 'gabarito-mestre': { source: SOURCE } } }) });
  const r = ligar(c);
  assert.match(r.comoVoltar, /apague `autoUpdate`/);
  assert.ok(!/apague `extraKnownMarketplaces/.test(r.comoVoltar));
});

// ---------- regressão ----------
test('autoupdate-preserva-outras-chaves: depois de gravar, as outras chaves e entradas seguem iguais', () => {
  const c = cenario({ settings: JSON.stringify({ model: 'x', extraKnownMarketplaces: { outro: { source: { source: 'github', repo: 'a/b' }, autoUpdate: false } } }) });
  ligar(c);
  const s = json(c.cfg);
  assert.equal(s.model, 'x');
  assert.deepEqual(s.extraKnownMarketplaces.outro, { source: { source: 'github', repo: 'a/b' }, autoUpdate: false });
  assert.equal(s.extraKnownMarketplaces['gabarito-mestre'].autoUpdate, true);
});

test('autoupdate-config-incerta-so-instrui: env relativo ⇒ nada gravado', () => {
  const home = dir('gm-au-home-');
  mkdirSync(join(home, '.claude', 'plugins'), { recursive: true });
  const r = comHome(home, () => ligarAutoupdate(dir('gm-au-raiz-'), { env: { CLAUDE_CONFIG_DIR: 'relativo' }, pluginRoot: PLUGIN_ROOT }));
  assert.equal(r.gravado, false);
  assert.deepEqual(readdirSync(join(home, '.claude')).sort(), ['plugins']);
});

test('conta-padrao-sem-instalacao-nao-grava: sem env e sem entrada casando ⇒ HOME/.claude/settings.json não existe', () => {
  const p = contaPadrao({ instalado: false });
  const r = comHome(p.home, () => ligar({ raiz: p.raiz, env: {}, pluginRoot: p.base }));
  assert.equal(r.gravado, false);
  assert.equal(existsSync(join(p.conta, 'settings.json')), false);
});

test('autoupdate-env-sem-instalacao-nao-grava: env válido, installed sem o plugin, known legível ⇒ não grava', () => {
  const c = cenario({ instalado: false });
  const r = ligar(c);
  assert.equal(r.gravado, false);
  assert.equal(r.motivo, 'instalacao_nao_identificada');
  assert.equal(lerS(c.cfg), null);
});

test('conta-padrao-plugin-fora-da-pasta-nao-grava: o installPath casa, mas o pluginRoot fica fora de HOME/.claude/plugins', () => {
  const p = contaPadrao({ dentro: false });
  const r = comHome(p.home, () => ligar({ raiz: p.raiz, env: {}, pluginRoot: p.base }));
  assert.equal(r.gravado, false);
  assert.equal(existsSync(join(p.conta, 'settings.json')), false);
});

test('autoupdate-settings-symlink-pendente-nao-grava: symlink para caminho inexistente ⇒ settings_ilegivel e link intacto', () => {
  const c = cenario();
  const pendente = join(dir('gm-au-pend-'), 'nao-existe.json');
  const elo = join(c.cfg, 'settings.json');
  symlinkSync(pendente, elo);
  const r = ligar(c);
  assert.equal(r.gravado, false);
  assert.equal(r.motivo, 'settings_ilegivel');
  assert.ok(lstatSync(elo).isSymbolicLink());
  assert.equal(existsSync(pendente), false);
});

test('autoupdate-settings-invalido-nada-grava: comentário ⇒ bytes iguais e settings_ilegivel', () => {
  const c = cenario({ settings: '{ // comentário\n}' });
  const r = ligar(c);
  assert.equal(r.gravado, false);
  assert.equal(r.motivo, 'settings_ilegivel');
  assert.equal(lerS(c.cfg), '{ // comentário\n}');
});

test('autoupdate-nao-toca-known-marketplaces: bytes do known e do installed iguais depois do sim', () => {
  const c = cenario({ settings: '{}' });
  const k = readFileSync(join(c.cfg, 'plugins', 'known_marketplaces.json'));
  const i = readFileSync(join(c.cfg, 'plugins', 'installed_plugins.json'));
  ligar(c);
  assert.deepEqual(readFileSync(join(c.cfg, 'plugins', 'known_marketplaces.json')), k);
  assert.deepEqual(readFileSync(join(c.cfg, 'plugins', 'installed_plugins.json')), i);
});

test('autoupdate-sem-source-nao-grava: known sem source e sem entrada ⇒ sem_source, nada gravado', () => {
  const c = cenario({ settings: "{}", source: null });
  const r = ligar(c);
  assert.equal(r.gravado, false);
  assert.equal(r.motivo, 'sem_source');
  assert.equal(lerS(c.cfg), '{}');
});

test('autoupdate-entrada-existente-mantem-source: o source próprio da entrada fica, mesmo diferente do known', () => {
  const proprio = { source: 'github', repo: 'gabrielnfc/gabarito-mestre' };
  const c = cenario({ settings: JSON.stringify({ extraKnownMarketplaces: { 'gabarito-mestre': { source: proprio } } }) });
  ligar(c);
  assert.deepEqual(json(c.cfg).extraKnownMarketplaces['gabarito-mestre'].source, proprio);
});

// ---------- Review Focus ----------
test('autoupdate-settings-vazio-grava: 0 bytes e só espaço valem {} e gravam só a chave', () => {
  for (const conteudo of ['', '  \n ']) {
    const c = cenario({ settings: conteudo });
    const r = ligar(c);
    assert.equal(r.gravado, true, JSON.stringify(conteudo));
    assert.deepEqual(Object.keys(json(c.cfg)), ['extraKnownMarketplaces']);
  }
});

test('autoupdate-extra-nao-objeto-nao-grava: extraKnownMarketplaces (ou a entrada) que não é objeto ⇒ settings_ilegivel, bytes iguais', () => {
  for (const orig of ['{"extraKnownMarketplaces":[]}', '{"extraKnownMarketplaces":"x"}', '{"extraKnownMarketplaces":{"gabarito-mestre":"x"}}', '{"extraKnownMarketplaces":{"gabarito-mestre":[]}}']) {
    const c = cenario({ settings: orig });
    const r = ligar(c);
    assert.equal(r.gravado, false, orig);
    assert.equal(r.motivo, 'settings_ilegivel', orig);
    assert.equal(lerS(c.cfg), orig);
  }
});

test('autoupdate-preserva-indentacao-tab: tab e CRLF do usuário se mantêm', () => {
  const c = cenario({ settings: '{\r\n\t"theme": "dark"\r\n}\r\n' });
  ligar(c);
  const t = lerS(c.cfg);
  assert.match(t, /\r\n\t"theme": "dark"/);
  assert.match(t, /\r\n\t"extraKnownMarketplaces": \{\r\n\t\t"gabarito-mestre"/);
  assert.ok(!/[^\r]\n/.test(t), 'só CRLF');
  const c2 = cenario({ settings: '{\n\t"a": 1\n}\n' });
  ligar(c2);
  assert.match(lerS(c2.cfg), /\n\t"extraKnownMarketplaces"/);
});

test('autoupdate-escrita-negada-sem-tmp: pasta sem escrita ⇒ ok:false escrita_falhou, sem .tmp, settings intacto', { skip: process.getuid?.() === 0 }, () => {
  const c = cenario({ settings: '{"a":1}' });
  chmodSync(c.cfg, 0o500);
  try {
    const r = ligar(c);
    assert.equal(r.ok, false);
    assert.equal(r.erro, 'escrita_falhou');
    assert.equal(typeof r.motivo, 'string');
  } finally { chmodSync(c.cfg, 0o700); }
  assert.equal(lerS(c.cfg), '{"a":1}');
  assert.deepEqual(readdirSync(c.cfg).filter((f) => f.endsWith('.tmp')), []);
});

test('autoupdate-falha-na-escrita-limpa-o-tmp: tmp pré-existente sem permissão ⇒ escrita_falhou e nenhum .tmp sobra', { skip: process.getuid?.() === 0 }, () => {
  const c = cenario({ settings: '{"a":1}' });
  const tmp = `${join(c.cfg, 'settings.json')}.${process.pid}.tmp`;
  writeFileSync(tmp, 'x');
  chmodSync(tmp, 0o400);
  const r = ligar(c);
  assert.equal(r.ok, false);
  assert.equal(r.erro, 'escrita_falhou');
  assert.deepEqual(readdirSync(c.cfg).filter((f) => f.endsWith('.tmp')), []);
  assert.equal(lerS(c.cfg), '{"a":1}');
});

test('autoupdate-source-copiado-literal: source com campos extras e aninhados é copiado fundo e igual', () => {
  const fundo = { source: 'git', url: 'https://example.invalid/m.git', ref: 'main', extra: { a: [1, { b: 2 }] } };
  const c = cenario({ settings: '{}', source: fundo });
  ligar(c);
  assert.deepEqual(json(c.cfg).extraKnownMarketplaces['gabarito-mestre'].source, fundo);
});

// ---------- costura P9 e uso ----------
test('autoupdate-cli-relido (P9): CLI real com --sim grava; a 2ª oferta lê oferecer:false', () => {
  const c = cenario({ settings: '{"a":1}' });
  const env = { ...process.env, CLAUDE_CONFIG_DIR: c.cfg, HOME: HOME_PROC, GABARITO_AVISO_UPDATE: '0' };
  const rodar = (...extra) => spawnSync(process.execPath, [CLI, 'autoupdate', '--root', c.raiz, ...extra], { encoding: 'utf8', env });
  const a = rodar();
  assert.equal(a.status, 0);
  assert.equal(JSON.parse(a.stdout).oferecer, true);
  assert.equal(lerS(c.cfg), '{"a":1}');
  const s = rodar('--sim');
  assert.equal(s.status, 0);
  const so = JSON.parse(s.stdout);
  assert.equal(so.gravado, true);
  assert.ok(so.arquivo.startsWith(TMP));
  assert.equal(json(c.cfg).extraKnownMarketplaces['gabarito-mestre'].autoUpdate, true);
  assert.equal(JSON.parse(rodar().stdout).oferecer, false);
});

test('autoupdate-cli-sem-env: CLI --sim sem CLAUDE_CONFIG_DIR e HOME tmp sem instalação ⇒ rc 0, gravado:false, nada em HOME', () => {
  const home = dir('gm-au-home-');
  const env = { ...process.env, HOME: home, GABARITO_AVISO_UPDATE: '0' };
  delete env.CLAUDE_CONFIG_DIR;
  const r = spawnSync(process.execPath, [CLI, 'autoupdate', '--root', dir('gm-au-raiz-'), '--sim'], { encoding: 'utf8', env });
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).gravado, false);
  assert.deepEqual(readdirSync(home), []);
});

test('autoupdate-cli-uso-cita-subcomando', () => {
  const r = spawnSync(process.execPath, [CLI, 'nada'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /autoupdate --root <d> \[--sim\]/);
});
