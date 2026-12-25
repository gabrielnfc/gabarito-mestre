/**
 * Testes do registro de hooks em hooks.json (T16) — separados de guards.test.mjs (GM-9 T1a).
 * Helpers em ./_comum.mjs; corpora em ./corpus. Mutações prescritas: ver o cabeçalho histórico em git (guards.test.mjs, antes do GM-9 T1a).
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { HOOKS, PLUGIN } from './_comum.mjs';

const COMANDOS_DO_DONO = ['reabrir-entrega', 'adiar', 'cortar', 'reabrir', 'encerrar'];

describe('hooks.json — registro dos hooks (T16)', () => {
  const cfg = JSON.parse(readFileSync(join(HOOKS, 'hooks.json'), 'utf8')).hooks;
  const cmds = (grupo) => grupo.hooks.map((h) => h.command);

  test('PreToolUse: um só matcher `.*` (kill switch vale para toda ferramenta), o mesmo comando node da guarda, timeout 5', () => {
    assert.deepEqual(cfg.PreToolUse.map((g) => g.matcher), ['.*']);
    for (const g of cfg.PreToolUse) {
      assert.deepEqual(cmds(g), ['node "${CLAUDE_PLUGIN_ROOT}/gates/dist/guarda.js"']);
      for (const h of g.hooks) { assert.equal(h.type, 'command'); assert.equal(h.timeout, 5); }
    }
    assert.ok(existsSync(join(PLUGIN, 'gates', 'dist', 'guarda.js')));
  });
  test('os guards bash antigos não existem nem são citados (R2/R3 vivem em guarda.js)', () => {
    // nomes montados por partes: o texto.test.sh proíbe citá-los em qualquer arquivo de plugins/**
    const nomes = ['destructive', 'production', 'versioning'].map((n) => ['guard', n].join('-'));
    const bruto = readFileSync(join(HOOKS, 'hooks.json'), 'utf8');
    for (const n of nomes) {
      assert.equal(bruto.includes(n), false, n);
      assert.equal(existsSync(join(HOOKS, `${n}.sh`)), false, `${n}.sh`);
    }
  });
  test('SessionStart tem session-card com matcher startup|resume|clear|compact e timeout 30', () => {
    assert.equal(cfg.SessionStart.length, 1);
    const g = cfg.SessionStart[0];
    assert.equal(g.matcher, 'startup|resume|clear|compact');
    assert.deepEqual(cmds(g), ['bash "${CLAUDE_PLUGIN_ROOT}/hooks/session-card.sh"']);
    assert.equal(g.hooks[0].timeout, 30);
  });
  test('UserPromptSubmit tem remind-orchestrator (timeout 5) e prompt-dono (timeout 3, GM-33 T22), sem matcher', () => {
    assert.equal(cfg.UserPromptSubmit.length, 1);
    const g = cfg.UserPromptSubmit[0];
    assert.equal(g.matcher, undefined);
    assert.deepEqual(cmds(g), ['bash "${CLAUDE_PLUGIN_ROOT}/hooks/remind-orchestrator.sh"', 'bash "${CLAUDE_PLUGIN_ROOT}/hooks/prompt-dono.sh"']);
    assert.equal(g.hooks[0].timeout, 5);
    assert.equal(g.hooks[1].timeout, 3);
    assert.equal(g.hooks[1].shell, 'bash');
    assert.equal(g.hooks[1].onFailure, undefined, 'o hook do prompt nunca bloqueia o prompt do dono');
  });
  test('SubagentStart tem regras-subagent sem matcher, shell bash e timeout 5; nenhum outro evento o usa (Q27)', () => {
    assert.equal(cfg.SubagentStart.length, 1);
    const g = cfg.SubagentStart[0];
    assert.equal(g.matcher, undefined);
    assert.deepEqual(cmds(g), ['bash "${CLAUDE_PLUGIN_ROOT}/hooks/regras-subagent.sh"']);
    assert.equal(g.hooks[0].type, 'command');
    assert.equal(g.hooks[0].shell, 'bash');
    assert.equal(g.hooks[0].timeout, 5);
    // sessão de orquestrador não recebe as regras: só SubagentStart as injeta
    for (const [ev, grupos] of Object.entries(cfg)) {
      if (ev === 'SubagentStart') continue;
      assert.equal(JSON.stringify(grupos).includes('regras-subagent'), false, ev);
    }
  });
  test('todo comando bash aponta para um script existente em hooks/ com shebang bash', () => {
    for (const grupos of Object.values(cfg)) for (const g of grupos) for (const h of g.hooks) {
      if (h.command.startsWith('node ')) continue; // guarda.js: coberto no teste dos matchers
      const m = h.command.match(/^bash "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/([a-z-]+\.sh)"$/);
      assert.ok(m, h.command);
      const p = join(HOOKS, m[1]);
      assert.ok(existsSync(p), p);
      assert.match(readFileSync(p, 'utf8').split('\n')[0], /^#!\/usr\/bin\/env bash$/);
    }
  });
  test('E2: Stop e SubagentStop sem matcher (stubs node, timeout 5) e módulo do mod existente', () => {
    const bruto = JSON.parse(readFileSync(join(HOOKS, 'hooks.json'), 'utf8'));
    for (const [ev, script] of [['Stop', 'stop-loop.mjs'], ['SubagentStop', 'uso-subagent.mjs']]) {
      assert.equal(bruto.hooks[ev].length, 1, ev);
      assert.equal(bruto.hooks[ev][0].matcher, undefined, ev);
      assert.deepEqual(cmds(bruto.hooks[ev][0]), [`node "\${CLAUDE_PLUGIN_ROOT}/gates/scripts/${script}"`], ev);
      assert.ok(existsSync(join(PLUGIN, 'gates', 'scripts', script)), script);
    }
    assert.equal(bruto.modules.length, 1);
    assert.ok(existsSync(join(HOOKS, bruto.modules[0])), bruto.modules[0]);
  });
  // Sem contexto de loop = cwd fora de qualquer repo (mkdtemp, sem git) e sem CLAUDE_PROJECT_DIR herdado:
  // o stub nunca depende da branch nem do .harness do checkout que roda a suite.
  let vazio;
  before(() => { vazio = mkdtempSync(join(tmpdir(), 'stubs-stop-')); });
  after(() => { rmSync(vazio, { recursive: true, force: true }); });
  const rodarStub = (script) => {
    const { CLAUDE_PROJECT_DIR: _fora, ...env } = process.env;
    return spawnSync(process.execPath, [join(PLUGIN, 'gates', 'scripts', script)], { input: '{"hook_event_name":"Stop"}', encoding: 'utf8', cwd: vazio, env });
  };
  test('E2: stubs de Stop e SubagentStop saem 0 sem imprimir nada (sem contexto de loop)', () => {
    for (const script of ['stop-loop.mjs', 'uso-subagent.mjs']) {
      const r = rodarStub(script);
      assert.equal(r.status, 0, script);
      assert.equal(r.stdout, '', script);
      assert.equal(r.stderr, '', script);
    }
  });
  test('E2: rodar os stubs não grava nada no cwd real (nem no .harness do checkout) nem no cwd isolado', () => {
    const harness = join(PLUGIN, '..', '..', '.harness');
    const ls = () => (existsSync(harness) ? readdirSync(harness, { recursive: true }).map(String).sort() : []);
    const antes = ls();
    for (const script of ['stop-loop.mjs', 'uso-subagent.mjs']) rodarStub(script);
    assert.deepEqual(ls(), antes);
    assert.deepEqual(readdirSync(vazio), []);
  });
  test('emenda-user-prompt-expansion-onfailure-block: matcher ancorado, node, timeout 10, onFailure block; liberar intacto', () => {
    const grupos = cfg.UserPromptExpansion;
    assert.deepEqual(grupos.map((g) => g.matcher), ['^gabarito-mestre:liberar$', '^gabarito-mestre:emenda$', '^gabarito-mestre:aprovar$', '^gabarito-mestre:responder$', '^gabarito-mestre:reabrir-entrega$', '^gabarito-mestre:adiar$', '^gabarito-mestre:cortar$', '^gabarito-mestre:reabrir$', '^gabarito-mestre:encerrar$', '^gabarito-mestre:gabarito$']);
    const g = grupos[1];
    assert.equal(g.hooks.length, 1);
    assert.equal(g.hooks[0].type, 'command');
    assert.equal(g.hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/emenda-dono.mjs"');
    assert.equal(g.hooks[0].timeout, 10);
    assert.equal(g.hooks[0].onFailure, 'block');
    assert.ok(existsSync(join(PLUGIN, 'gates', 'scripts', 'emenda-dono.mjs')));
    // o matcher é âncora de fim a fim: não pega `emendaX`, `x:emenda` nem `emenda` sem o plugin
    const re = new RegExp(g.matcher);
    assert.equal(re.test('gabarito-mestre:emenda'), true);
    for (const n of ['gabarito-mestre:emendaX', 'gabarito-mestre:emenda ', 'x:gabarito-mestre:emenda', 'emenda', 'gabarito-mestre:liberar']) assert.equal(re.test(n), false, n);
  });
  test('emenda-dono-bloqueia-sem-repo: o comando da emenda fora de repositório sai com block e "nada foi gravado"; outro comando e stdin ruim (T10 implementou o hook: o stub saiu)', () => {
    const rodar = (input) => spawnSync(process.execPath, [join(PLUGIN, 'gates', 'scripts', 'emenda-dono.mjs')], { input, encoding: 'utf8' });
    const fora = mkdtempSync(join(tmpdir(), 'emenda-sem-repo-'));
    const r = rodar(JSON.stringify({ hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:emenda', command_args: 'aprovar 3', cwd: fora }));
    assert.equal(r.status, 0);
    const o = JSON.parse(r.stdout);
    assert.equal(o.decision, 'block');
    assert.match(o.reason, /fora_de_repo/);
    assert.match(o.reason, /Emenda recusada/);
    // outro comando: silêncio total (o hook só age no matcher do próprio comando)
    const outro = rodar(JSON.stringify({ hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:liberar', command_args: 'T1' }));
    assert.equal(outro.status, 0);
    assert.equal(outro.stdout, '');
    assert.equal(outro.stderr, '');
    // stdin ausente e não JSON: não dá para saber que não é o nosso comando, então bloqueia (como o liberar)
    for (const ruim of ['', 'não é json', '[]', 'null']) {
      const b = rodar(ruim);
      assert.equal(b.status, 0, ruim);
      assert.equal(JSON.parse(b.stdout).decision, 'block', ruim);
    }
  });
  test('comandos-do-dono-onfailure-block: 5 matchers ancorados, 1 só script, node, timeout 10, onFailure block (GM-15 T7; GM-18 T2 M2c)', () => {
    const grupos = cfg.UserPromptExpansion.filter((g) => COMANDOS_DO_DONO.some((n) => g.matcher === `^gabarito-mestre:${n}$`));
    assert.equal(grupos.length, 5);
    assert.ok(existsSync(join(PLUGIN, 'gates', 'scripts', 'comando-dono.mjs')));
    for (const g of grupos) {
      assert.equal(g.hooks.length, 1);
      assert.equal(g.hooks[0].type, 'command');
      assert.equal(g.hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/comando-dono.mjs"');
      assert.equal(g.hooks[0].timeout, 10);
      assert.equal(g.hooks[0].onFailure, 'block', g.matcher);
      const re = new RegExp(g.matcher);
      for (const n of ['gabarito-mestre:reabrir-entregaX', 'gabarito-mestre:adiarX', 'x:gabarito-mestre:cortar', 'gabarito-mestre:reabrir ', 'reabrir', 'gabarito-mestre:encerrarX', 'x:gabarito-mestre:encerrar', 'gabarito-mestre:encerrar ']) assert.equal(re.test(n), false, `${g.matcher} pegou ${n}`);
    }
    // `reabrir` não pega `reabrir-entrega` (e vice-versa): cada comando cai em exatamente 1 grupo
    for (const n of COMANDOS_DO_DONO) assert.equal(cfg.UserPromptExpansion.filter((g) => new RegExp(g.matcher).test(`gabarito-mestre:${n}`)).length, 1, n);
  });
  test('pausa-do-dono-onfailure-block (GM-32 T16): `/gabarito` tem matcher ancorado, node, timeout 10, onFailure block e o script existe', () => {
    const g = cfg.UserPromptExpansion.filter((x) => x.matcher === '^gabarito-mestre:gabarito$');
    assert.equal(g.length, 1);
    assert.equal(g[0].hooks.length, 1);
    assert.equal(g[0].hooks[0].type, 'command');
    assert.equal(g[0].hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/pausa-dono.mjs"');
    assert.equal(g[0].hooks[0].timeout, 10);
    assert.equal(g[0].hooks[0].onFailure, 'block');
    assert.ok(existsSync(join(PLUGIN, 'gates', 'scripts', 'pausa-dono.mjs')));
    const re = new RegExp(g[0].matcher);
    assert.equal(re.test('gabarito-mestre:gabarito'), true);
    for (const n of ['gabarito-mestre:gabarito-doctor', 'gabarito-mestre:gabarito ', 'x:gabarito-mestre:gabarito', 'gabarito', 'gabarito-mestre:gabaritoX']) assert.equal(re.test(n), false, n);
    for (const n of ['gabarito-mestre:gabarito-loop', 'gabarito-mestre:gabarito-doctor', 'gabarito-mestre:liberar']) assert.equal(cfg.UserPromptExpansion.filter((x) => new RegExp(x.matcher).test(n) && /pausa-dono/.test(x.hooks[0].command)).length, 0, n);
  });
  test('hooks-json-aprovar-onfailure-block: matcher ancorado, node, timeout 10, onFailure block; liberar e emenda intactos (E4 T1)', () => {
    const grupos = cfg.UserPromptExpansion;
    assert.equal(grupos.length, 4 + COMANDOS_DO_DONO.length + 1, 'os 4 primeiros, os 5 do dono e o /gabarito da pausa (GM-32 T16)');
    const g = grupos[2];
    assert.equal(g.matcher, '^gabarito-mestre:aprovar$');
    assert.equal(g.hooks.length, 1);
    assert.equal(g.hooks[0].type, 'command');
    assert.equal(g.hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/aprovar-spec.mjs"');
    assert.equal(g.hooks[0].timeout, 10);
    assert.equal(g.hooks[0].onFailure, 'block');
    assert.ok(existsSync(join(PLUGIN, 'gates', 'scripts', 'aprovar-spec.mjs')));
    const re = new RegExp(g.matcher);
    assert.equal(re.test('gabarito-mestre:aprovar'), true);
    for (const n of ['gabarito-mestre:aprovarX', 'gabarito-mestre:aprovar ', 'x:gabarito-mestre:aprovar', 'aprovar', 'gabarito-mestre:emenda', 'gabarito-mestre:liberar']) assert.equal(re.test(n), false, n);
    // os dois anteriores não mudaram
    assert.equal(grupos[0].hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/liberar-teto.mjs"');
    assert.equal(grupos[1].hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/emenda-dono.mjs"');
    assert.equal(grupos[0].hooks[0].onFailure, 'block');
    assert.equal(grupos[1].hooks[0].onFailure, 'block');
    // o 4º grupo (REQ-PRG-1): responder, mesmas propriedades
    const r4 = grupos[3];
    assert.equal(r4.matcher, '^gabarito-mestre:responder$');
    assert.equal(r4.hooks.length, 1);
    assert.equal(r4.hooks[0].type, 'command');
    assert.equal(r4.hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/responder.mjs"');
    assert.equal(r4.hooks[0].timeout, 10);
    assert.equal(r4.hooks[0].onFailure, 'block');
    assert.ok(existsSync(join(PLUGIN, 'gates', 'scripts', 'responder.mjs')));
    const re4 = new RegExp(r4.matcher);
    assert.equal(re4.test('gabarito-mestre:responder'), true);
    for (const n of ['gabarito-mestre:responderX', 'gabarito-mestre:responder ', 'x:gabarito-mestre:responder', 'responder', 'gabarito-mestre:aprovar']) assert.equal(re4.test(n), false, n);
  });
  test('aprovar-hook-real-nao-e-mais-stub: o hook da T8 recusa fora de repo com a causa (fora_de_repo), não com "não implementado"; entrada de outro comando fica em silêncio; nada é criado', () => {
    const rodar = (input, cwd) => spawnSync(process.execPath, [join(PLUGIN, 'gates', 'scripts', 'aprovar-spec.mjs')], { input, encoding: 'utf8', cwd });
    const fora = mkdtempSync(join(tmpdir(), 'aprovar-hook-'));
    const r = rodar(JSON.stringify({ hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:aprovar', command_args: '', cwd: fora }), fora);
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    const o = JSON.parse(r.stdout);
    assert.equal(o.decision, 'block');
    assert.match(o.reason, /fora_de_repo/);
    assert.doesNotMatch(o.reason, /não implementado/);
    const outro = rodar(JSON.stringify({ hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:liberar', command_args: 'T1', cwd: fora }), fora);
    assert.equal(outro.status, 0);
    assert.equal(outro.stdout, '');
    for (const input of ['', 'não é json', '[]', 'null']) {
      const x = rodar(input, fora);
      assert.equal(x.status, 0, input);
      assert.equal(JSON.parse(x.stdout).decision, 'block', input);
    }
    assert.deepEqual(readdirSync(fora), [], 'nada foi criado no cwd');
  });
  test('plugin.json não declara "hooks" (chave duplicada quebra o load)', () => {
    const pj = JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8'));
    assert.equal(pj.hooks, undefined);
  });
});
