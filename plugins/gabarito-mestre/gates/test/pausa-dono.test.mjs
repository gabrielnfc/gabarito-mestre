/**
 * GM-32 T16 (REQ-GRD-3, REQ-SEG-1): o hook `UserPromptExpansion` `pausa-dono.mjs` de `/gabarito pausar|retomar` e a leitura `-p` de `lib/sessao-p.mjs`.
 *
 * O hook grava `.harness/PAUSAR` com o autor `dono` e `loop.pausa` no diário; o CLI (`pausa.mjs`) grava `orquestrador`. Subagent e sessão `-p` não pausam.
 * A sessão `-p` se vê pelo argumento do processo `claude` (S1 da GM-27, 12 de 12): só as opções antes do 1º texto. O teste real usa um `claude` falso: um
 * link com esse nome para o `node`, de modo que o processo pai do hook tem `comm` = `claude` e os argumentos que o teste escolhe (`-p`/`--print` do node
 * fazem o papel do `-p` do claude; um script no lugar do 1º texto faz o papel do pedido interativo). Nenhuma sessão real é aberta.
 *
 * MUTAÇÕES: T16d o hook aceita `-p` ⇒ hook-recusa-p · T16h a leitura vê o texto do pedido como opção ⇒ hook-texto-com-p-no-pedido ·
 * T16i o hook não confere o agente ⇒ hook-recusa-subagent · T16j o hook não grava o autor dono ⇒ hook-grava-dono · ver `mutacoes/gm32-t16.json`.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { git } from './_adaptador-helpers.mjs';
import { argumentosTemP } from '../lib/sessao-p.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const HOOK = join(AQUI, '..', 'scripts', 'pausa-dono.mjs');
const COMANDO = 'gabarito-mestre:gabarito';
const em = '2026-12-22T10:00:00.000Z';

describe('argumentosTemP: só as opções antes do 1º texto', () => {
  const tem = (args, comm = '') => argumentosTemP(args, comm);
  test('-p e --print entre as opções valem; --print=… também', () => {
    for (const a of ['claude -p', 'claude -p oi', 'claude --print oi', 'claude --print=x oi', 'claude --model opus -p', 'claude -c -p', 'claude --verbose --print',
      '/Users/x/.local/share/claude/versions/2.1.352 -p x', 'claude -pc x', 'claude --dangerously-skip-permissions -p x']) {
      assert.equal(tem(a), true, a);
    }
  });
  test('o texto do pedido com -p dentro não é opção', () => {
    for (const a of ['claude pedido com -p dentro', 'claude "x" -p', 'claude -c pedido -p', 'claude --verbose faça isso -p', 'claude oi --print', 'claude -- -p', 'claude -c -- -p', 'claude']) {
      assert.equal(tem(a), false, a);
    }
  });
  test('valor de opção não é o 1º texto: --model opus -p', () => {
    assert.equal(tem('claude --model opus -p x'), true);
    assert.equal(tem('claude --permission-mode plan --print'), true);
    assert.equal(tem('claude --add-dir /a /b -p'), true, 'opção de lista: o valor vai até a próxima opção');
    assert.equal(tem('claude --allowedTools Bash Read --print x'), true);
    assert.equal(tem('claude --model=opus -p'), true);
  });
  test('opção de 1 valor exato: pula 1 valor, e só 1', () => {
    assert.equal(tem('claude --model opus -p x'), true);
    assert.equal(tem('claude --model opus texto -p'), false, 'depois do valor, o 1º texto fecha as opções');
    for (const o of ['--model', '--permission-mode', '--output-format', '--input-format', '--max-turns', '--session-id', '--fallback-model', '--effort', '--max-budget-usd', '--permission-prompt-tool']) {
      assert.equal(tem(`claude ${o} v -p x`), true, o);
      assert.equal(tem(`claude ${o} v pedido -p`), false, o);
    }
  });
  test('aridade incerta: -p/--print depois de opção de valor livre ou desconhecida ⇒ null (não leu, recusa); sem -p depois, false', () => {
    for (const a of ['claude --append-system-prompt be brief -p x', 'claude --system-prompt a b -p x', 'claude --settings {"a": 1} -p x', 'claude --debug api -p x',
      'claude --agents {"a": 1} --print x', 'claude -d api -p x', 'claude --nova-opcao valor -p x', 'claude --nova-opcao valor texto -p', 'claude --append-system-prompt be brief --print',
      'claude --verbose --system-prompt a b -p x', 'claude --debug -p', 'claude --settings /tmp/a.json --print']) {
      assert.equal(tem(a), null, a);
    }
    for (const a of ['claude --append-system-prompt be brief pedido', 'claude --debug api pedido', 'claude --system-prompt a b', 'claude --nova-opcao valor texto', 'claude --settings /tmp/a.json oi']) {
      assert.equal(tem(a), false, a);
    }
    assert.equal(tem('claude -p --system-prompt a b'), true, '-p antes da opção incerta vale');
    assert.equal(tem('claude --system-prompt=a -p'), true, '--x=v tem aridade conhecida');
  });
  test('o caminho do executável com espaço sai pelo comm (macOS traz o caminho inteiro)', () => {
    const comm = '/Users/Fulano de Tal/.local/share/claude/versions/2.1.352';
    assert.equal(tem(`${comm} -p x`, comm), true);
    assert.equal(tem(`${comm} pedido -p`, comm), false);
    assert.equal(tem(`${comm}`, comm), false);
  });
  test('cada opção sem valor deixa o texto seguinte ser o pedido, e cada opção de lista leva o valor até a próxima opção', () => {
    for (const o of ['-c', '--continue', '--verbose', '--dangerously-skip-permissions', '--ide', '--strict-mcp-config', '--bg', '--fork-session', '--no-session-persistence', '--include-partial-messages', '-h', '--help', '-v', '--version']) {
      assert.equal(tem(`claude ${o} pedido -p`), false, `${o}: o texto depois dela é o pedido`);
      assert.equal(tem(`claude ${o} -p`), true, `${o}: -p logo depois`);
    }
    for (const o of ['--add-dir', '--allowedTools', '--allowed-tools', '--disallowedTools', '--disallowed-tools', '--mcp-config', '--tools', '--plugin-dir']) {
      assert.equal(tem(`claude ${o} a b -p`), true, `${o}: a lista vai até a próxima opção`);
      assert.equal(tem(`claude ${o} a b pedido`), false, `${o}: sem -p`);
    }
  });
  test('-p agrupado com outras letras (`-pc`) e só com uma barra; `--p…` que não é --print não conta', () => {
    assert.equal(tem('claude -pc x'), true);
    assert.equal(tem('claude -cp x'), true);
    assert.equal(tem('claude --plugin-dir /x oi'), false);
    assert.equal(tem('claude --permission-mode plan oi'), false);
  });
  test('vazio, só espaços ou não texto: não deu para ler (null)', () => {
    for (const a of ['', '   ', undefined, null, 7]) assert.equal(tem(a), null, String(a));
  });
});

// ── o `claude` falso ───────────────────────────────────────────────────────────────────────────────────────────────────────
const RUNNER = `
const { spawnSync } = require('node:child_process');
const r = spawnSync(process.execPath, [process.env.HOOK_ALVO], { input: process.env.HOOK_ENTRADA, encoding: 'utf8', env: { ...process.env }, timeout: 20000 });
require('node:fs').writeFileSync(process.env.HOOK_SAIDA, JSON.stringify({ status: r.status, stdout: r.stdout, stderr: r.stderr }));
`;

/** Pasta de trabalho com o `claude` falso (link para o node), o runner e o repositório. */
function ambiente({ sombraDoPs = false } = {}) {
  const pai = realpathSync(mkdtempSync(join(tmpdir(), 'gm-pdono-')));
  const bin = join(pai, 'bin');
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'claude'));
  writeFileSync(join(pai, 'runner.cjs'), RUNNER);
  if (sombraDoPs) {
    const real = spawnSync('which', ['ps'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(join(bin, 'ps'), `#!/bin/sh\nfor a in "$@"; do case "$a" in args=*|*args=*) exit 1;; esac; done\nexec ${real} "$@"\n`);
    chmodSync(join(bin, 'ps'), 0o755);
  }
  const repo = join(pai, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'README.md'), 'x\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'inicio');
  mkdirSync(join(repo, '.harness', 'entregas', 'GM-9'), { recursive: true });
  git(repo, 'checkout', '-q', '-b', 'feat/GM-9-x');
  return { pai, bin, repo };
}

/** Roda o hook sob o `claude` falso. `modo`: `interativa` (`claude runner.cjs …`), `p` (`claude -p`), `print` (`claude --print`), `texto-com-p` (`claude runner.cjs pedido com -p`). */
function rodarHook(a, entrada, { modo = 'interativa', cwd = a.repo, env = {} } = {}) {
  const saida = join(a.pai, `saida-${Math.random().toString(36).slice(2)}.json`);
  const args = {
    interativa: [join(a.pai, 'runner.cjs')],
    'texto-com-p': [join(a.pai, 'runner.cjs'), 'pedido', 'com', '-p', 'dentro', '--print'],
    p: ['-p', `require(${JSON.stringify(join(a.pai, 'runner.cjs'))})`],
    print: ['--print', `require(${JSON.stringify(join(a.pai, 'runner.cjs'))})`],
    'valor-livre-antes-de-p': ['--require', join(a.pai, 'runner.cjs'), '-p', '0'],
    'desconhecida-antes-de-print': ['-r', join(a.pai, 'runner.cjs'), '--print', '0'],
    'opcao-antes-de-p': ['--max-old-space-size=256', '-p', `require(${JSON.stringify(join(a.pai, 'runner.cjs'))})`],
  }[modo];
  const r = spawnSync(join(a.bin, 'claude'), args, {
    cwd,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, PATH: `${a.bin}:${process.env.PATH}`, HOOK_ALVO: HOOK, HOOK_ENTRADA: typeof entrada === 'string' ? entrada : JSON.stringify(entrada), HOOK_SAIDA: saida, CLAUDE_PROJECT_DIR: a.repo, GABARITO_VAGA_TOKEN: '', ...env },
  });
  assert.equal(existsSync(saida), true, `o claude falso não rodou o hook: ${r.stderr}`);
  const o = JSON.parse(readFileSync(saida, 'utf8'));
  let json = null;
  try { json = JSON.parse(o.stdout); } catch { /* silêncio */ }
  return { status: o.status, stdout: o.stdout, stderr: o.stderr, json };
}

const entradaDe = (a, args, extra = {}) => ({ hook_event_name: 'UserPromptExpansion', command_name: COMANDO, command_args: args, session_id: 'sess-dono-1', cwd: a.repo, ...extra });
const arquivo = (a) => join(a.repo, '.harness', 'PAUSAR');
const lerArquivo = (a) => JSON.parse(readFileSync(arquivo(a), 'utf8'));
const eventosLoop = (a) => {
  const dir = join(a.repo, '.harness', 'entregas', 'GM-9');
  return readdirSync(dir).filter((f) => /^events\..+\.jsonl$/.test(f))
    .flatMap((f) => readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter((e) => e.tipo === 'loop.pausa');
};
const bloqueado = (r, re) => {
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json?.decision, 'block', r.stdout);
  if (re) assert.match(r.json.reason, re);
};

describe('pausa-dono.mjs: o hook do dono', () => {
  test('hook-grava-dono: pausar grava {autor: dono, motivo, em} no principal e loop.pausa pausado; a guarda real nega', async () => {
    const a = ambiente();
    const r = rodarHook(a, entradaDe(a, 'pausar'));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.json?.decision, undefined, r.stdout);
    assert.match(r.json.systemMessage, /[Pp]ausado/);
    const g = lerArquivo(a);
    assert.deepEqual(Object.keys(g).sort(), ['autor', 'em', 'motivo']);
    assert.equal(g.autor, 'dono');
    assert.equal(typeof g.motivo, 'string');
    assert.equal(Number.isNaN(Date.parse(g.em)), false);
    const ev = eventosLoop(a);
    assert.equal(ev.length, 1);
    assert.deepEqual(ev[0].dados, { estado: 'pausado' });
    assert.equal(ev[0].sessao, 'sess-dono-1');
    const { autorDaPausa, raizesDePausa } = await import('../dist/guarda.js');
    assert.equal(autorDaPausa(raizesDePausa(a.repo, a.repo)), 'dono');
  });

  test('hook-retoma-qualquer-uma: remove a do dono, a do orquestrador, a sem autor e a antiga; loop.pausa retomado', () => {
    for (const texto of [JSON.stringify({ autor: 'dono', motivo: 'm', em }), JSON.stringify({ autor: 'orquestrador', motivo: 'm', em }), JSON.stringify({ motivo: 'm', em }), 'pausado\n']) {
      const a = ambiente();
      writeFileSync(arquivo(a), texto);
      const r = rodarHook(a, entradaDe(a, 'retomar'));
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.json?.decision, undefined, `${texto}: ${r.stdout}`);
      assert.match(r.json.systemMessage, /[Rr]etomado/);
      assert.equal(existsSync(arquivo(a)), false, texto);
      assert.deepEqual(eventosLoop(a).map((e) => e.dados.estado), ['retomado'], texto);
    }
  });

  test('hook-pausar-sobre-a-do-orquestrador: o dono assume, o autor vira dono', () => {
    const a = ambiente();
    writeFileSync(arquivo(a), JSON.stringify({ autor: 'orquestrador', motivo: 'esperando', em }));
    const r = rodarHook(a, entradaDe(a, 'pausar'));
    assert.equal(r.json?.decision, undefined, r.stdout);
    assert.equal(lerArquivo(a).autor, 'dono');
  });

  test('hook-pausar-sobre-a-do-dono-nao-reescreve: o arquivo fica e ninguém grava de novo', () => {
    const a = ambiente();
    const antes = JSON.stringify({ autor: 'dono', motivo: 'primeiro', em });
    writeFileSync(arquivo(a), antes);
    const r = rodarHook(a, entradaDe(a, 'pausar'));
    assert.equal(r.json?.decision, undefined, r.stdout);
    assert.match(r.json.systemMessage, /[Jj]á pausado/);
    assert.equal(readFileSync(arquivo(a), 'utf8'), antes);
    assert.deepEqual(eventosLoop(a), []);
  });

  test('hook-retoma-as-duas-raizes: PAUSAR no principal e na worktree somem, a sessão na worktree', () => {
    const a = ambiente();
    const wt = join(a.pai, 'wt');
    git(a.repo, 'worktree', 'add', '-q', '-b', 'wt/GM-9-1', wt);
    for (const raiz of [a.repo, wt]) {
      mkdirSync(join(raiz, '.harness'), { recursive: true });
      writeFileSync(join(raiz, '.harness', 'PAUSAR'), JSON.stringify({ autor: 'dono', motivo: 'm', em }));
    }
    const r = rodarHook(a, entradaDe(a, 'retomar', { cwd: wt }), { cwd: wt, env: { CLAUDE_PROJECT_DIR: wt } });
    assert.equal(r.json?.decision, undefined, r.stdout);
    assert.match(r.json.systemMessage, /[Rr]etomado/);
    assert.equal(existsSync(join(a.repo, '.harness', 'PAUSAR')), false, 'a do principal');
    assert.equal(existsSync(join(wt, '.harness', 'PAUSAR')), false, 'a da worktree');
  });

  test('hook-retomar-sem-pausa: diz que não estava pausado e não grava', () => {
    const a = ambiente();
    const r = rodarHook(a, entradaDe(a, 'retomar'));
    assert.match(r.json.systemMessage, /[Nn]ão estava pausado/);
    assert.deepEqual(eventosLoop(a), []);
  });

  test('hook-recusa-p: sessão -p (-p e --print, com opção antes) não pausa nem retoma, e nada é gravado', () => {
    for (const modo of ['p', 'print', 'opcao-antes-de-p', 'valor-livre-antes-de-p', 'desconhecida-antes-de-print']) {
      for (const verbo of ['pausar', 'retomar']) {
        const a = ambiente();
        if (verbo === 'retomar') writeFileSync(arquivo(a), JSON.stringify({ autor: 'dono', motivo: 'm', em }));
        const antes = existsSync(arquivo(a)) ? readFileSync(arquivo(a), 'utf8') : null;
        const r = rodarHook(a, entradaDe(a, verbo), { modo });
        bloqueado(r, /-p/);
        assert.match(r.json.reason, /mod|interativa/, 'indica o caminho');
        assert.equal(existsSync(arquivo(a)) ? readFileSync(arquivo(a), 'utf8') : null, antes, `${modo} ${verbo}`);
        assert.deepEqual(eventosLoop(a), [], `${modo} ${verbo}`);
      }
    }
  });

  test('hook-texto-com-p-no-pedido: -p e --print DEPOIS do 1º texto não são opção; a sessão interativa pausa', () => {
    const a = ambiente();
    const r = rodarHook(a, entradaDe(a, 'pausar'), { modo: 'texto-com-p' });
    assert.equal(r.json?.decision, undefined, r.stdout);
    assert.equal(lerArquivo(a).autor, 'dono');
  });

  test('hook-sem-ler-o-argumento-recusa: o ps não devolve o argumento ⇒ block, indica o mod, nada gravado', () => {
    const a = ambiente({ sombraDoPs: true });
    for (const verbo of ['pausar', 'retomar']) {
      const r = rodarHook(a, entradaDe(a, verbo));
      bloqueado(r, /mod/);
      assert.equal(existsSync(arquivo(a)), false);
    }
  });

  test('hook-recusa-subagent: agent_id presente ⇒ block, qualquer valor, nada gravado', () => {
    const a = ambiente();
    for (const agent_id of ['a1', '', 0, null]) {
      bloqueado(rodarHook(a, entradaDe(a, 'pausar', { agent_id })), /subagent|agent_id/);
      assert.equal(existsSync(arquivo(a)), false, JSON.stringify(agent_id));
    }
  });

  test('hook-entrada-ruim-bloqueia: stdin vazio, não JSON, lista e objeto sem comando', () => {
    const a = ambiente();
    for (const entrada of ['', 'não é json', '[]', '7', 'null']) bloqueado(rodarHook(a, entrada), /stdin/);
    assert.equal(existsSync(arquivo(a)), false);
  });

  test('hook-outro-comando-e-argumento-do-mod-ficam-calados: só `pausar` e `retomar` exatos agem', () => {
    const a = ambiente();
    for (const entrada of [entradaDe(a, 'pausar', { command_name: 'gabarito-mestre:liberar' }), entradaDe(a, 'painel ocultar'), entradaDe(a, ''), entradaDe(a, 'pausar agora'), entradaDe(a, 'PAUSAR'), entradaDe(a, 'pausar;retomar'), entradaDe(a, undefined)]) {
      const r = rodarHook(a, entrada);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout, '', JSON.stringify(entrada));
      assert.equal(existsSync(arquivo(a)), false);
    }
  });

  test('hook-pausar-com-espacos-ao-redor: " pausar " vale', () => {
    const a = ambiente();
    assert.equal(rodarHook(a, entradaDe(a, ' pausar ')).json?.decision, undefined);
    assert.equal(lerArquivo(a).autor, 'dono');
  });

  test('hook-ponteiro-ilegivel-nao-pausa-nem-retoma: o principal é desconhecido ⇒ block, nada gravado nem removido', () => {
    const a = ambiente();
    const wt = join(a.repo, '.harness', 'worktrees', 'T1');
    git(a.repo, 'worktree', 'add', '-q', '-b', 'wt/GM-9-1', wt);
    writeFileSync(arquivo(a), JSON.stringify({ autor: 'dono', motivo: 'm', em }));
    chmodSync(join(wt, '.git'), 0o000);
    try {
      for (const verbo of ['pausar', 'retomar']) {
        bloqueado(rodarHook(a, entradaDe(a, verbo, { cwd: wt }), { cwd: wt }), /ilegível|principal/);
        assert.equal(existsSync(arquivo(a)), true);
      }
    } finally {
      chmodSync(join(wt, '.git'), 0o644);
    }
  });

  test('hook-da-worktree-grava-no-principal: cwd na worktree, o arquivo vai para o checkout principal', () => {
    const a = ambiente();
    const wt = join(a.repo, '.harness', 'worktrees', 'T1');
    git(a.repo, 'worktree', 'add', '-q', '-b', 'wt/GM-9-1', wt);
    const r = rodarHook(a, entradaDe(a, 'pausar', { cwd: wt }), { cwd: wt });
    assert.equal(r.json?.decision, undefined, r.stdout);
    assert.equal(existsSync(arquivo(a)), true);
    assert.equal(existsSync(join(wt, '.harness', 'PAUSAR')), false);
  });

  test('hook-diario-ausente-pausa-assim-mesmo: sem pasta de entrega a pausa vale e a mensagem avisa', () => {
    const a = ambiente();
    git(a.repo, 'checkout', '-q', 'main');
    const r = rodarHook(a, entradaDe(a, 'pausar'));
    assert.equal(r.json?.decision, undefined, r.stdout);
    assert.equal(lerArquivo(a).autor, 'dono');
    assert.match(r.json.systemMessage, /diário/);
  });

  test('hook-fora-de-repo-bloqueia: cwd sem repositório ⇒ block e nada criado', () => {
    const a = ambiente();
    const fora = realpathSync(mkdtempSync(join(tmpdir(), 'gm-pdono-fora-')));
    const r = rodarHook(a, entradaDe(a, 'pausar', { cwd: fora }), { cwd: fora, env: { CLAUDE_PROJECT_DIR: fora } });
    bloqueado(r, /fora de repositório/);
    assert.equal(existsSync(join(fora, '.harness')), false);
  });

  test('hook-retirada-que-nao-se-confirma-bloqueia: o arquivo não sai ⇒ block "continua pausado"', { skip: process.getuid?.() === 0 }, () => {
    const a = ambiente();
    writeFileSync(arquivo(a), JSON.stringify({ autor: 'dono', motivo: 'm', em }));
    chmodSync(join(a.repo, '.harness'), 0o555);
    try {
      bloqueado(rodarHook(a, entradaDe(a, 'retomar')), /continua pausado/);
      assert.equal(existsSync(arquivo(a)), true);
    } finally {
      chmodSync(join(a.repo, '.harness'), 0o755);
    }
  });

  test('hook-sessao-de-vaga-sem-posse-nao-grava: token sem posse ⇒ block, nada gravado', () => {
    const a = ambiente();
    const r = rodarHook(a, entradaDe(a, 'pausar'), { env: { GABARITO_VAGA_TOKEN: 'abcdef0123456789abcdef0123456789', GABARITO_VAGA: 'v1' } });
    bloqueado(r, /vaga|posse/);
    assert.equal(existsSync(arquivo(a)), false);
  });
});
