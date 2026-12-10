/**
 * Testes de `lib/config-claude.mjs` (GM-24 T1, REQ-CFG-1, plano B da T0-Q5): onde mora a pasta de config do Claude Code.
 *
 * MUTAÇÕES PRESCRITAS (arquivo: gates/lib/config-claude.mjs; cada uma tem que derrubar o teste nomeado):
 *  MC1-a ignorar o env                                   ⇒ `env-absoluto-vale`
 *  MC1-b aceitar env relativo                            ⇒ `config-dir-relativo-usa-home`
 *  MC1-c env com \0 aceito                               ⇒ `config-dir-com-nul-usa-home`
 *  n3-a  (plano B) sem transcript e sem env ⇒ certo:true ⇒ `config-dir-ausente-sem-transcript-incerto`
 *  MC1-d não exigir installed_plugins.json               ⇒ `transcript-sem-installed-plugins-incerto`
 *  MC1-e não resolver realpath do transcript             ⇒ `transcript-por-symlink-vale-pelo-real`
 *  MC1-f env vazio tratado como definido                 ⇒ `config-dir-vazio-usa-home`
 *  MC1-g transcript sem ancestral `projects` aceito      ⇒ `transcript-sem-projects-incerto`
 *  MC1-h env vence o transcript invertido                ⇒ `env-vence-transcript`
 *  MC1-i ehConfigPadrao sem realpath                     ⇒ `eh-config-padrao-por-symlink`
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dirConfigClaude, ehConfigPadrao } from '../lib/config-claude.mjs';

const tmp = (p) => mkdtempSync(join(realpathSync(tmpdir()), `${p}-`));

/** Pasta de config falsa: `<raiz>/plugins/installed_plugins.json` (opcional) e `<raiz>/projects/p/x.jsonl`. */
function conta({ instalados = true } = {}) {
  const raiz = tmp('cfg');
  mkdirSync(join(raiz, 'plugins'), { recursive: true });
  if (instalados) writeFileSync(join(raiz, 'plugins', 'installed_plugins.json'), '{"plugins":{}}');
  mkdirSync(join(raiz, 'projects', 'p'), { recursive: true });
  const transcript = join(raiz, 'projects', 'p', 'x.jsonl');
  writeFileSync(transcript, '');
  return { raiz, transcript };
}

const HOME = tmp('home');
const env = (o = {}) => ({ HOME, USERPROFILE: HOME, ...o });
// homedir() lê HOME no POSIX
const comHome = (f) => { const a = process.env.HOME; process.env.HOME = HOME; try { return f(); } finally { process.env.HOME = a; } };

test('env-absoluto-vale: CLAUDE_CONFIG_DIR absoluto ⇒ ele, certo', () => {
  const c = conta();
  assert.deepEqual(dirConfigClaude(env({ CLAUDE_CONFIG_DIR: c.raiz })), { dir: c.raiz, certo: true });
});

test('env-vence-transcript: env válido vence o transcript de outra pasta', () => {
  const a = conta();
  const b = conta();
  assert.deepEqual(dirConfigClaude(env({ CLAUDE_CONFIG_DIR: a.raiz }), { transcriptPath: b.transcript }), { dir: a.raiz, certo: true });
});

test('config-dir-vazio-usa-home: vazio sem transcript ⇒ HOME/.claude, incerto', () => {
  const r = comHome(() => dirConfigClaude(env({ CLAUDE_CONFIG_DIR: '' })));
  assert.deepEqual(r, { dir: join(HOME, '.claude'), certo: false });
});

test('config-dir-relativo-usa-home: relativo ⇒ HOME/.claude e certo=false', () => {
  const r = comHome(() => dirConfigClaude(env({ CLAUDE_CONFIG_DIR: 'cfg-b' })));
  assert.equal(r.dir, join(HOME, '.claude'));
  assert.equal(r.certo, false);
});

test('config-dir-com-nul-usa-home: \\0 ⇒ HOME/.claude e certo=false', () => {
  const r = comHome(() => dirConfigClaude(env({ CLAUDE_CONFIG_DIR: `${tmpdir()}/a\0b` })));
  assert.deepEqual(r, { dir: join(HOME, '.claude'), certo: false });
});

test('config-dir-ausente-sem-transcript-incerto (plano B, n3): {} ⇒ HOME/.claude, certo=false', () => {
  assert.deepEqual(comHome(() => dirConfigClaude({ HOME })), { dir: join(HOME, '.claude'), certo: false });
  assert.deepEqual(comHome(() => dirConfigClaude(env(), {})), { dir: join(HOME, '.claude'), certo: false });
});

test('config-dir-ausente-com-transcript-valido: sem env, transcript sob <X>/projects com installed_plugins ⇒ X, certo', () => {
  const c = conta();
  assert.deepEqual(dirConfigClaude(env(), { transcriptPath: c.transcript }), { dir: c.raiz, certo: true });
});

test('env-relativo-com-transcript-valido: env inválido cai no transcript', () => {
  const c = conta();
  assert.deepEqual(dirConfigClaude(env({ CLAUDE_CONFIG_DIR: 'rel' }), { transcriptPath: c.transcript }), { dir: c.raiz, certo: true });
});

test('transcript-sem-installed-plugins-incerto: sem installed_plugins.json ⇒ HOME/.claude, certo=false', () => {
  const c = conta({ instalados: false });
  const r = comHome(() => dirConfigClaude(env(), { transcriptPath: c.transcript }));
  assert.deepEqual(r, { dir: join(HOME, '.claude'), certo: false });
});

test('transcript-sem-projects-incerto: caminho sem ancestral `projects` ⇒ incerto', () => {
  const c = conta();
  const solto = join(c.raiz, 'plugins', 'solto.jsonl');
  writeFileSync(solto, '');
  const r = comHome(() => dirConfigClaude(env(), { transcriptPath: solto }));
  assert.equal(r.certo, false);
  assert.equal(r.dir, join(HOME, '.claude'));
});

test('transcript-inexistente-ou-invalido-incerto: ausente, vazio, não-string, com \\0 ⇒ incerto sem lançar', () => {
  const c = conta();
  for (const t of [join(c.raiz, 'projects', 'p', 'nao-existe.jsonl'), '', null, undefined, 42, `${c.transcript}\0x`]) {
    const r = comHome(() => dirConfigClaude(env(), { transcriptPath: t }));
    assert.deepEqual(r, { dir: join(HOME, '.claude'), certo: false }, String(t));
  }
});

test('transcript-por-symlink-vale-pelo-real: symlink para dentro da conta resolve pelo realpath', () => {
  const c = conta();
  const fora = tmp('fora');
  const elo = join(fora, 'elo.jsonl');
  symlinkSync(c.transcript, elo);
  assert.deepEqual(dirConfigClaude(env(), { transcriptPath: elo }), { dir: c.raiz, certo: true });
});

test('transcript-de-subagent-aninhado: projects/p/<sessao>/subagents/agent.jsonl ⇒ mesma conta', () => {
  const c = conta();
  const d = join(c.raiz, 'projects', 'p', 'sess', 'subagents');
  mkdirSync(d, { recursive: true });
  const t = join(d, 'agent-a1.jsonl');
  writeFileSync(t, '');
  assert.deepEqual(dirConfigClaude(env(), { transcriptPath: t }), { dir: c.raiz, certo: true });
});

test('env-nao-string-cai-no-transcript: CLAUDE_CONFIG_DIR não-string não lança e não impede o plano B', () => {
  const c = conta();
  assert.deepEqual(dirConfigClaude(env({ CLAUDE_CONFIG_DIR: 42 }), { transcriptPath: c.transcript }), { dir: c.raiz, certo: true });
});

test('sem-argumentos-nao-lanca: env undefined/objeto vazio', () => {
  assert.equal(typeof comHome(() => dirConfigClaude()).dir, 'string');
  assert.equal(comHome(() => dirConfigClaude({})).certo, false);
});

test('eh-config-padrao: HOME/.claude é padrão; outra pasta não', () => {
  mkdirSync(join(HOME, '.claude'), { recursive: true });
  assert.equal(ehConfigPadrao(join(HOME, '.claude'), HOME), true);
  assert.equal(ehConfigPadrao(tmp('outra'), HOME), false);
});

test('eh-config-padrao-por-symlink: symlink para HOME/.claude conta como padrão; inexistente compara texto', () => {
  mkdirSync(join(HOME, '.claude'), { recursive: true });
  const elo = join(tmp('elo'), 'cfg');
  symlinkSync(join(HOME, '.claude'), elo);
  assert.equal(ehConfigPadrao(elo, HOME), true);
  const home2 = tmp('home2');
  assert.equal(ehConfigPadrao(join(home2, '.claude'), home2), true);
  assert.equal(ehConfigPadrao(join(home2, 'outro'), home2), false);
});
