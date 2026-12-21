// GM-31 T5 (REQ-SES-1): a guarda numa sessão de vaga sem posse só lê; o estado do loop (fila, vaga, sessão) só pelo orquestrador.
// Sessão real nunca: a "dona" e a "cópia" são processos node com nome `claude-*` (link para o node), com teto de vida, encerrados pelo teste pelo pid.
// A guarda, o cartão de sessão e os comandos rodam como FILHOS dessas sessões: o ancestral `claude` mais próximo é quem decide a posse (M2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eventosDe, montar } from './_adaptador-helpers.mjs';
import { spawnSync } from 'node:child_process';
import * as V from '../dist/vaga.js';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const GUARDA = join(GATES, 'dist', 'guarda.js');
const CARTAO = join(GATES, 'scripts', 'cartao-sessao.mjs');
const PLUGIN = join(GATES, '..');
const SO_LEITURA = /sessão de vaga sem posse/;

const SERVIDOR = `
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
const ttl = setTimeout(() => process.exit(0), 100000);
const rl = createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
rl.on('line', (l) => {
  const req = JSON.parse(l);
  const p = spawn(req.cmd, req.args, { env: req.env, cwd: req.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (rc) => process.stdout.write(JSON.stringify({ rid: req.rid, rc, out, err: err.slice(0, 3000) }) + '\\n'));
  p.stdin.end(req.input ?? '');
});
void ttl;
`;

/** Uma "sessão claude": processo node com nome `claude-*`; o que roda por `exec` é filho dele. */
class Claude {
  constructor(cen, nome) {
    const link = join(cen.bin, nome);
    if (!existsSync(link)) symlinkSync(process.execPath, link);
    this.link = link;
    this.p = spawn(link, [cen.servidor], { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: process.env.PATH } });
    this.pid = this.p.pid;
    this.vivo = true;
    this.pendentes = new Map();
    this.n = 0;
    this.saiu = new Promise((ok) => this.p.on('exit', () => { this.vivo = false; ok(); }));
    createInterface({ input: this.p.stdout }).on('line', (l) => {
      const r = JSON.parse(l);
      this.pendentes.get(r.rid)?.(r);
      this.pendentes.delete(r.rid);
    });
    cen.sessoes.push(this);
  }

  async exec({ cmd = process.execPath, args = [], env, input = '', cwd }) {
    const rid = ++this.n;
    return new Promise((ok, falha) => {
      const t = setTimeout(() => falha(new Error(`sessão sem resposta: ${args.join(' ').slice(0, 120)}`)), 60000);
      this.pendentes.set(rid, (x) => { clearTimeout(t); ok(x); });
      this.p.stdin.write(`${JSON.stringify({ rid, cmd, args, env, input, cwd })}\n`);
    });
  }

  async encerrar() {
    if (!this.vivo) return;
    try { process.kill(this.pid, 'SIGTERM'); } catch { /* já saiu */ }
    await this.saiu;
  }
}

function cenario() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm31-t5g-')));
  const cen = {
    base, estado: join(base, 'estado'), bin: join(base, 'bin'), home: join(base, 'home'), servidor: join(base, 'servidor.mjs'), conta: join(base, 'conta'),
    plugin: join(base, 'plugin'), sessoes: [], repo: montar({ branch: 'wt/GM-10-8' }),
  };
  for (const d of [cen.estado, cen.bin, cen.home, cen.conta, join(cen.plugin, '.claude-plugin')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(cen.plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'gabarito-mestre', version: '1.1.0' }));
  writeFileSync(cen.servidor, SERVIDOR);
  cen.claude = (nome) => new Claude(cen, nome);
  /** O ambiente de um hook: com a vaga (token), ou sem. */
  cen.env = ({ token, extra = {} } = {}) => ({
    PATH: process.env.PATH, HOME: cen.home, TMPDIR: base, CLAUDE_PLUGIN_ROOT: PLUGIN, CLAUDE_PROJECT_DIR: cen.repo, GABARITO_ESTADO_DIR: cen.estado,
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GABARITO_INSTALLED_PLUGINS: '/nao/existe.json',
    ...(token === undefined ? {} : { GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: token }), ...extra,
  });
  cen.limpar = async () => { for (const s of cen.sessoes) { try { process.kill(s.pid, 'SIGKILL'); } catch { /* já saiu */ } } await Promise.all(cen.sessoes.map((s) => s.saiu)); };
  return cen;
}

async function caso(fn) {
  const cen = cenario();
  try { await fn(cen); } finally { await cen.limpar(); }
}

const novoToken = () => randomBytes(24).toString('hex');

/** Reserva ocupada da vaga `vaga-a` pela mesma via do CLI (`mudarReserva`); a regente é o próprio teste. */
function reservar(cen, token = novoToken()) {
  const r = V.mudarReserva('vaga-a', { GABARITO_ESTADO_DIR: cen.estado }, () => ({
    token, nome: 'GM-99 validação', entrega: 'GM-99', em: Date.now(), prazo: Date.now() + 600000, tentativas: 1, ids: [],
    regente: { sessao: 'regente-1', pid: process.pid, inicio: V.inicioDoProcesso(process.pid), entrega: 'GM-99', repo: cen.repo, conta: cen.conta },
  }));
  assert.equal(r.ok && r.mudou, true);
  return token;
}

/** O hook de início do cartão, como filho da sessão `S` (o `GABARITO_PID_RAIZ` é o pid dela, como o `session-card.sh` faz). */
async function cartao(cen, S, token, sessao, origem) {
  const r = await S.exec({
    args: [CARTAO, '--hook', '--root', cen.repo, '--plugin-root', cen.plugin, '--agora', '2026-12-18T12:00:00Z'], cwd: cen.repo,
    env: cen.env({ token, extra: { GABARITO_PID_RAIZ: String(S.pid) } }), input: JSON.stringify({ session_id: sessao, source: origem }),
  });
  assert.equal(r.rc, 0, r.err);
  return r.out.trim() === '' ? null : JSON.parse(r.out);
}

let nGuarda = 0;
/** A guarda como filha da sessão `S`. */
async function guardar(cen, S, token, tool, input, { extra = {}, env = {} } = {}) {
  const r = await S.exec({
    args: [GUARDA], cwd: cen.repo, env: cen.env({ token, extra: env }),
    input: JSON.stringify({ tool_name: tool, tool_input: input, permission_mode: 'default', session_id: `g5-${process.pid}-${++nGuarda}`, cwd: cen.repo, ...extra }),
  });
  assert.equal(r.rc, 0, r.err);
  const j = r.out.trim() === '' ? {} : JSON.parse(r.out);
  return { decisao: j.hookSpecificOutput?.permissionDecision, motivo: j.hookSpecificOutput?.permissionDecisionReason ?? '', stdout: r.out, stderr: r.err };
}

/** A dona: sessão `claude-d1` com a posse tomada pelo hook de início (startup). */
async function dona(cen, { sessao = 'dona1111-aaaa', nome = 'claude-d1' } = {}) {
  const token = reservar(cen);
  const D = cen.claude(nome);
  const j = await cartao(cen, D, token, sessao, 'startup');
  assert.match(j.hookSpecificOutput.additionalContext, /^GABARITO/, 'a dona recebe o cartão');
  return { D, token, sessao };
}

const posseDe = (cen, token) => V.lerPosseDoToken(cen.estado, 'vaga-a', token);

// ── a guarda de uma cópia só lê ──────────────────────────────────────────────────────────────────────────────────────────────────

test('copia-so-le: a cópia lê (Read, Grep, Glob, pwd, ls, git status) e todo o resto é negado, mcp, Agent, Monitor e desconhecida incluídos', async () => {
  await caso(async (cen) => {
    const { token } = await dona(cen);
    const C = cen.claude('claude-c1'); // outro processo com o mesmo token: cópia
    const arq = join(cen.repo, 'README.md');
    const nega = async (tool, input, rotulo) => {
      const r = await guardar(cen, C, token, tool, input);
      assert.equal(r.decisao, 'deny', `${rotulo ?? tool}: ${r.stdout.slice(0, 200)}`);
      assert.match(r.motivo, SO_LEITURA, rotulo ?? tool);
      assert.doesNotMatch(r.motivo, new RegExp(token), 'o token nunca sai em mensagem');
      assert.doesNotMatch(r.motivo, new RegExp(cen.estado.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'o caminho da pasta de estado nunca sai em mensagem');
    };
    const passa = async (tool, input, rotulo) => {
      const r = await guardar(cen, C, token, tool, input);
      assert.doesNotMatch(r.motivo, SO_LEITURA, `${rotulo ?? tool}: a leitura não é negada pela vaga`);
      assert.notEqual(r.decisao, 'deny', `${rotulo ?? tool}: ${r.stdout.slice(0, 200)}`);
    };
    await passa('Read', { file_path: arq });
    await passa('Grep', { pattern: 'x', path: cen.repo });
    await passa('Glob', { pattern: '*.md' });
    for (const command of ['pwd', 'ls', 'ls src', 'ls /tmp/a_b-c.d/e', 'git status', 'git branch --show-current']) await passa('Bash', { command }, command);
    for (const [tool, input] of [
      ['Write', { file_path: join(cen.repo, 'x.txt'), content: 'x' }],
      ['Edit', { file_path: arq, old_string: 'x', new_string: 'y' }],
      ['NotebookEdit', { notebook_path: join(cen.repo, 'n.ipynb'), new_source: 'x' }],
      ['Agent', { subagent_type: 'general-purpose', prompt: 'p' }],
      ['Task', { subagent_type: 'general-purpose', prompt: 'p' }],
      ['Monitor', { command: 'pwd' }],
      ['mcp__plugin_x__ler', { a: 1 }],
      ['FerramentaQueNaoExiste', { a: 1 }],
      ['PowerShell', { command: 'pwd' }],
    ]) await nega(tool, input);
    for (const command of [
      'git status; touch x', 'ls $(x)', 'git diff --output=x', 'pwd && ls', 'pwd & ls', 'pwd | cat', 'ls > f', 'cat < f', 'ls `x`', 'ls\ntouch x', 'pwd\n', 'echo oi', 'cat README.md',
      'ls -la', 'ls a b', 'ls ~', 'ls *', 'ls $HOME', 'ls (x)', 'git branch', 'git branch --show-current x', 'git status -s', 'git  status', ' git status', 'git status ', 'ls  src', 'git log',
    ]) await nega('Bash', { command }, JSON.stringify(command));
  });
});

test('sem-token-nada-muda: sem GABARITO_VAGA_TOKEN a guarda decide como sempre e não lê a pasta de estado', async () => {
  await caso(async (cen) => {
    const S = cen.claude('claude-s1');
    // pasta de estado que nem existe e variáveis tortas: sem token nada disso é lido
    for (const env of [{}, { GABARITO_ESTADO_DIR: join(cen.base, 'nao-existe') }, { GABARITO_ESTADO_DIR: 'relativo/x' }, { GABARITO_VAGA: 'vaga-a' }]) {
      for (const [tool, input] of [['Write', { file_path: join(cen.repo, 'x.txt'), content: 'x' }], ['Agent', { subagent_type: 'general-purpose', prompt: 'p' }], ['mcp__x__y', {}], ['Bash', { command: 'echo oi' }], ['Foo', {}]]) {
        const r = await guardar(cen, S, undefined, tool, input, { env });
        assert.equal(r.decisao, undefined, `${tool} ${JSON.stringify(env)}: ${r.stdout}`);
        assert.equal(r.stdout, '', tool);
      }
      assert.equal((await guardar(cen, S, undefined, 'Bash', { command: 'vercel --prod' }, { env })).decisao, 'ask', 'a guarda normal segue valendo');
    }
    // token vazio ou só espaços também é "sem token"
    for (const t of ['', '   ']) {
      const r = await guardar(cen, S, undefined, 'Write', { file_path: join(cen.repo, 'x.txt'), content: 'x' }, { env: { GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: t } });
      assert.equal(r.decisao, undefined, JSON.stringify(t));
    }
  });
});

test('posse-ilegivel-nega: posse torta, link, token que não é o vigente ou token torto ⇒ só leitura, e a mensagem manda recuperar', async () => {
  await caso(async (cen) => {
    const { D, token } = await dona(cen);
    const escreve = { file_path: join(cen.repo, 'x.txt'), content: 'x' };
    assert.equal((await guardar(cen, D, token, 'Write', escreve)).decisao, undefined, 'a dona escreve');
    const arq = join(cen.estado, readdirSync(cen.estado).find((n) => /\.posse\./.test(n)));
    const bytes = readFileSync(arq);
    unlinkSync(arq);
    writeFileSync(arq, '{torto', { mode: 0o600 });
    const r = await guardar(cen, D, token, 'Write', escreve);
    assert.equal(r.decisao, 'deny');
    assert.match(r.motivo, SO_LEITURA);
    assert.match(r.motivo, /sessao recuperar/, 'a saída: o que fazer com a vaga presa');
    unlinkSync(arq);
    const alvo = join(cen.base, 'alvo');
    writeFileSync(alvo, bytes, { mode: 0o600 });
    symlinkSync(alvo, arq);
    assert.equal((await guardar(cen, D, token, 'Write', escreve)).decisao, 'deny', 'link não vale');
    unlinkSync(arq);
    writeFileSync(arq, bytes, { mode: 0o600 });
    assert.equal((await guardar(cen, D, token, 'Write', escreve)).decisao, undefined, 'a posse volta e a dona volta a escrever');
    assert.equal((await guardar(cen, D, novoToken(), 'Write', escreve)).decisao, 'deny', 'token que não é o vigente');
    assert.equal((await guardar(cen, D, 'curto', 'Write', escreve)).decisao, 'deny', 'token torto');
    assert.equal((await guardar(cen, D, token, 'Write', escreve, { env: { GABARITO_VAGA: '../x' } })).decisao, 'deny', 'apelido torto');
  });
});

test('sem-confirmacao-nega: com token e sem posse (o hook de início ainda não rodou) só lê', async () => {
  await caso(async (cen) => {
    const token = reservar(cen);
    const A = cen.claude('claude-a1');
    for (const [tool, input] of [['Write', { file_path: join(cen.repo, 'x.txt'), content: 'x' }], ['Agent', { subagent_type: 'general-purpose', prompt: 'p' }], ['Bash', { command: 'echo oi' }]]) {
      const r = await guardar(cen, A, token, tool, input);
      assert.equal(r.decisao, 'deny', tool);
      assert.match(r.motivo, SO_LEITURA, tool);
    }
    assert.notEqual((await guardar(cen, A, token, 'Bash', { command: 'git status' })).decisao, 'deny', 'ler pode');
    // o hook de início cria a posse: agora trabalha
    await cartao(cen, A, token, 'aaaa1111-bbbb', 'startup');
    assert.equal((await guardar(cen, A, token, 'Write', { file_path: join(cen.repo, 'x.txt'), content: 'x' })).decisao, undefined);
  });
});

test('posse-renova-no-clear: a conversa muda e o processo fica: a dona escreve antes e depois do hook, e a posse guarda a conversa nova', async () => {
  await caso(async (cen) => {
    const { D, token, sessao } = await dona(cen);
    const escreve = { file_path: join(cen.repo, 'x.txt'), content: 'x' };
    const antes = posseDe(cen, token);
    assert.deepEqual([antes.sessao, antes.pid, antes.id], [sessao, D.pid, 'dona1111']);
    assert.equal((await guardar(cen, D, token, 'Write', escreve)).decisao, undefined, 'dona mesmo antes do hook do /clear');
    const j = await cartao(cen, D, token, 'clear2222-bbbb', 'clear');
    assert.match(j.hookSpecificOutput.additionalContext, /^GABARITO/);
    const depois = posseDe(cen, token);
    assert.deepEqual([depois.sessao, depois.pid, depois.id], ['clear2222-bbbb', D.pid, 'dona1111'], 'a conversa muda, o id e o processo ficam');
    assert.equal((await guardar(cen, D, token, 'Write', escreve)).decisao, undefined);
  });
});

test('posse-renova-no-attach: a dona morre, o mesmo sessionId volta em outro processo: nega até o hook, e depois trabalha', async () => {
  await caso(async (cen) => {
    const { D, token, sessao } = await dona(cen);
    const escreve = { file_path: join(cen.repo, 'x.txt'), content: 'x' };
    await D.encerrar();
    const E = cen.claude('claude-e1');
    const antes = await guardar(cen, E, token, 'Write', escreve);
    assert.equal(antes.decisao, 'deny', 'antes do hook a retomada ainda não é dona');
    assert.match(antes.motivo, SO_LEITURA);
    const j = await cartao(cen, E, token, sessao, 'resume');
    assert.match(j.hookSpecificOutput.additionalContext, /^GABARITO/, 'a retomada recebe o cartão');
    const p = posseDe(cen, token);
    assert.deepEqual([p.pid, p.id, p.sessao], [E.pid, 'dona1111', sessao]);
    assert.equal((await guardar(cen, E, token, 'Write', escreve)).decisao, undefined, 'depois do hook trabalha');
  });
});

test('posse-compact-continua-dona: compactação não muda a posse, e a dona segue escrevendo', async () => {
  await caso(async (cen) => {
    const { D, token, sessao } = await dona(cen);
    const arq = join(cen.estado, readdirSync(cen.estado).find((n) => /\.posse\./.test(n)));
    const antes = readFileSync(arq, 'utf8');
    const j = await cartao(cen, D, token, sessao, 'compact');
    assert.match(j.hookSpecificOutput.additionalContext, /^GABARITO/, 'o cartão da compactação segue o de sempre');
    assert.equal(readFileSync(arq, 'utf8'), antes, 'nada mudou na posse');
    assert.equal((await guardar(cen, D, token, 'Write', { file_path: join(cen.repo, 'x.txt'), content: 'x' })).decisao, undefined);
  });
});

test('filho-com-token-recusado: claude -p aberto pelo Bash da dona herda o token e é recusado; a dona segue', async () => {
  await caso(async (cen) => {
    const { D, token } = await dona(cen);
    const escreve = { file_path: join(cen.repo, 'x.txt'), content: 'x' };
    // o filho: um processo `claude-f1` (link para o node) aberto pela dona, que roda a guarda como filha dele
    const link = join(cen.bin, 'claude-f1');
    symlinkSync(process.execPath, link);
    const CORPO = "const r=require('node:child_process').spawnSync(process.execPath,[process.argv[1]],{env:process.env,input:require('node:fs').readFileSync(0,'utf8'),encoding:'utf8'});process.stdout.write(r.stdout)";
    const r = await D.exec({
      cmd: link, args: ['-e', CORPO, GUARDA], cwd: cen.repo, env: cen.env({ token }),
      input: JSON.stringify({ tool_name: 'Write', tool_input: escreve, permission_mode: 'default', session_id: 'filho-1', cwd: cen.repo }),
    });
    assert.notEqual(r.out.trim(), '', `o filho foi julgado: ${r.err}`);
    const j = JSON.parse(r.out);
    assert.equal(j.hookSpecificOutput.permissionDecision, 'deny', 'o filho, com o token, não escreve');
    assert.match(j.hookSpecificOutput.permissionDecisionReason, SO_LEITURA);
    assert.equal((await guardar(cen, D, token, 'Write', escreve)).decisao, undefined, 'a dona segue escrevendo');
  });
});

test('subagent-da-dona-segue-a-guarda-normal: o subagent roda no processo da dona, herda o token e é julgado como sempre', async () => {
  await caso(async (cen) => {
    const { D, token } = await dona(cen);
    const S = cen.claude('claude-s9'); // sem vaga: a referência da guarda normal
    for (const [tool, input] of [
      ['Write', { file_path: join(cen.repo, 'x.txt'), content: 'x' }],
      ['Write', { file_path: join(cen.repo, '.git', 'config'), content: 'x' }],
      ['Bash', { command: 'vercel --prod' }],
      ['Bash', { command: 'echo oi' }],
      ['Agent', { subagent_type: 'general-purpose', prompt: 'p' }],
    ]) {
      const ref = await guardar(cen, S, undefined, tool, input, { extra: { agent_id: 'sub1' } });
      const r = await guardar(cen, D, token, tool, input, { extra: { agent_id: 'sub1' } });
      assert.equal(r.decisao, ref.decisao, `${tool} ${JSON.stringify(input).slice(0, 60)}`);
      assert.equal(r.motivo, ref.motivo, tool);
      assert.doesNotMatch(r.motivo, SO_LEITURA, tool);
    }
  });
});

test('estado-relativo-nega-na-guarda: pasta de estado relativa, HOME relativo ou nenhuma variável, com token, é pasta ilegível: só leitura e nenhum hook cai', async () => {
  await caso(async (cen) => {
    const { D, token } = await dona(cen);
    const escreve = { file_path: join(cen.repo, 'x.txt'), content: 'x' };
    for (const env of [{ GABARITO_ESTADO_DIR: 'rel/estado' }, { GABARITO_ESTADO_DIR: '', HOME: 'rel/home' }, { GABARITO_ESTADO_DIR: '', HOME: '' }]) {
      const r = await guardar(cen, D, token, 'Write', escreve, { env });
      assert.equal(r.decisao, 'deny', JSON.stringify(env));
      assert.match(r.motivo, SO_LEITURA, JSON.stringify(env));
      assert.notEqual((await guardar(cen, D, token, 'Read', { file_path: join(cen.repo, 'README.md') }, { env })).decisao, 'deny', 'ler pode');
    }
    // `XDG_STATE_HOME` relativo é ignorado e cai no HOME (que aqui não tem a vaga): a vaga some, a dona não é reconhecida
    const x = await guardar(cen, D, token, 'Write', escreve, { env: { GABARITO_ESTADO_DIR: '', XDG_STATE_HOME: 'rel' } });
    assert.equal(x.decisao, 'deny');
  });
});

// ── o estado do loop só pelo orquestrador (GM-26 T6, GM-31 T2) ───────────────────────────────────────────────────────────────────

const ESTADO = /registro da conversa só pelo orquestrador/;

test('estado-com-barra-invertida: `scripts\\loop.mjs decidido` e as irmãs são negados; `fumaca-loop.mjs` segue', async () => {
  await caso(async (cen) => {
    const S = cen.claude('claude-s2');
    const sub = { agent_id: 'sub1' };
    const nega = async (command) => {
      const r = await guardar(cen, S, undefined, 'Bash', { command }, { extra: sub });
      assert.equal(r.decisao, 'deny', JSON.stringify(command));
      assert.match(r.motivo, ESTADO, JSON.stringify(command));
    };
    const segue = async (command) => {
      const r = await guardar(cen, S, undefined, 'Bash', { command }, { extra: sub });
      assert.doesNotMatch(r.motivo, ESTADO, JSON.stringify(command));
    };
    for (const sc of ['decidido --texto x', 'fila resolver --item d1', 'vaga registrar a --raiz /x', 'sessao abrir vaga-a --entrega GM-99 --assunto x']) {
      await nega(`node scripts\\loop.mjs ${sc}`);
      await nega(`node .\\scripts\\loop.mjs ${sc}`);
      await nega(`node C:\\repo\\gates\\scripts\\loop.mjs ${sc}`);
      await nega(`node scripts/loop.mjs ${sc}`);
      await nega(`node scripts\\\\loop.mjs ${sc}`);
      await nega(`node scripts/loop.mjs ${sc.replace(' ', ' \\\n')}`); // continuação de linha depois do subcomando
      await nega(`node lo\\op.mjs ${sc}`); // a barra no meio do nome (bash a apaga)
      await nega(`node loo\\p.mjs ${sc}`); // o shell apaga as duas barras
    }
    await segue('node scripts\\fumaca-loop.mjs decidido');
    await segue('node fumaca-loop.mjs decidido');
    await segue('node scripts/fumaca-loop.mjs fila resolver');
    // GM-27 T1: `proxima` não é consulta (grava o estado da fila): o piso segue sem casar, e a lista do papel nega com a mensagem dela
    await segue('node scripts\\loop.mjs proxima');
    const prox = await guardar(cen, S, undefined, 'Bash', { command: 'node scripts\\loop.mjs proxima' }, { extra: sub });
    assert.equal(prox.decisao, 'deny');
    assert.match(prox.motivo, /fora da lista do papel/);
    await segue('node scripts\\loop.mjs fila listar');
    await segue('node scripts\\loop.mjs vaga listar');
    // a consulta com a barra do caminho para a direita passa pela lista; com a barra invertida o shell cola `scriptsloop.mjs` (não é o script), e a lista, na dúvida, nega
    for (const command of ['node scripts/loop.mjs fila listar', 'node scripts/loop.mjs vaga listar']) {
      const r = await guardar(cen, S, undefined, 'Bash', { command }, { extra: sub });
      assert.doesNotMatch(r.motivo, /fora da lista do papel/, command);
    }
    const inv = await guardar(cen, S, undefined, 'Bash', { command: 'node scripts\\loop.mjs fila listar' }, { extra: sub });
    assert.match(inv.motivo, /fora da lista do papel/);
    // o orquestrador (sem agent_id) segue com qualquer das formas
    const orq = await guardar(cen, S, undefined, 'Bash', { command: 'node scripts\\loop.mjs decidido' });
    assert.doesNotMatch(orq.motivo, ESTADO);
  });
});

test('mensagem-de-estado-cobre-registro-fila-vaga-e-sessao: o texto diz o que a regra nega e mantém a frase que os outros testes leem', async () => {
  await caso(async (cen) => {
    const S = cen.claude('claude-s3');
    for (const sc of ['decidido --texto x', 'fila resolver --item d1', 'vaga registrar a --raiz /x', 'sessao abrir vaga-a --entrega GM-99 --assunto x']) {
      const r = await guardar(cen, S, undefined, 'Bash', { command: `node scripts/loop.mjs ${sc}` }, { extra: { agent_id: 'sub1' } });
      assert.equal(r.decisao, 'deny');
      assert.match(r.motivo, ESTADO, 'a frase antiga fica inteira: outros testes a leem');
      for (const palavra of ['registro', 'fila', 'vaga', 'sessão']) assert.match(r.motivo, new RegExp(palavra), `a mensagem cita ${palavra}`);
    }
  });
});

test('limites-declarados-do-estado: o comentário da regra cita as chaves, o xargs e os argumentos em lista, e a guarda de fato não os vê', async () => {
  const fonte = readFileSync(join(GATES, 'src', 'guarda.ts'), 'utf8');
  const i = fonte.indexOf('const COMANDO_DE_ESTADO_RE');
  assert.ok(i > 0);
  const comentario = fonte.slice(fonte.lastIndexOf('/**', i), i);
  assert.match(comentario, /Limite declarado/);
  assert.match(comentario, /chaves/, 'expansão com chaves');
  assert.match(comentario, /xargs/, 'argumentos que chegam por xargs');
  assert.match(comentario, /lista/, 'argumentos em lista');
  await caso(async (cen) => {
    const S = cen.claude('claude-s4');
    for (const command of [
      'node scripts/loop.mjs {fila,x} resolver',
      'echo fila resolver | xargs node scripts/loop.mjs',
      'set -- fila resolver; node scripts/loop.mjs "$@"',
      'args=(fila resolver); node scripts/loop.mjs "${args[@]}"',
    ]) {
      const r = await guardar(cen, S, undefined, 'Bash', { command }, { extra: { agent_id: 'sub1' } });
      assert.doesNotMatch(r.motivo, ESTADO, `${command}: o limite declarado: o piso (regex) não vê`);
      // GM-27 T1: a lista fechada do papel NEGA essas 4 formas (subcomando fora da lista), com a mensagem dela
      assert.equal(r.decisao, 'deny', `${command}: a lista do papel nega`);
      assert.match(r.motivo, /fora da lista do papel/, command);
    }
  });
});

test('ps-travado-nega-antes-do-hook: com todo `ps` travado a guarda da cópia e da dona nega bem antes dos 5 s do hook; com só `ps -p` travado a dona passa e a cópia segue negada (GM-27 T38)', async () => {
  await caso(async (cen) => {
    const { D, token } = await dona(cen);
    const C = cen.claude('claude-c1');
    const escreve = { file_path: join(cen.repo, 'x.txt'), content: 'x' };
    // 'tudo': todo `ps` trava. 'so-p': a tabela (`ps -A`, que já traz o início) responde e `ps -p` trava: a guarda não chama mais `ps -p`.
    for (const [modo, corpo] of [['tudo', 'exec sleep 30'], ['so-p', 'case "$1" in -A) exec /bin/ps "$@";; *) exec sleep 30;; esac']]) {
      const bin = join(cen.base, `ps-${modo}`);
      mkdirSync(bin);
      writeFileSync(join(bin, 'ps'), `#!/bin/sh\n${corpo}\n`);
      chmodSync(join(bin, 'ps'), 0o755);
      for (const [quem, S] of [['cópia', C], ['dona', D]]) {
        const t0 = Date.now();
        const r = await guardar(cen, S, token, 'Write', escreve, { env: { PATH: `${bin}:${process.env.PATH}` } });
        const ms = Date.now() - t0;
        if (modo === 'so-p' && quem === 'dona') {
          assert.equal(r.decisao, undefined, `so-p dona: a tabela basta, a dona é aceita: ${r.stdout.slice(0, 200)}`);
        } else {
          assert.equal(r.decisao, 'deny', `${modo} ${quem}: ${r.stdout.slice(0, 200)}`);
          assert.match(r.motivo, SO_LEITURA, `${modo} ${quem}`);
        }
        assert.ok(ms < 4000, `${modo} ${quem}: o hook inteiro levou ${ms} ms (o do Claude Code vence em 5000)`);
      }
    }
    // o `ps` volta: a dona escreve de novo (o travado não ficou gravado em lugar nenhum)
    assert.equal((await guardar(cen, D, token, 'Write', escreve)).decisao, undefined);
  });
});

// ── a guarda sem `vaga.js`: carga só com token ────────────────────────────────────────────────────────────────────────────────────

/** A guarda de uma cópia do `dist` em que `vaga.js` falta (`ausente`) ou lança na carga (`lanca`); entrada pelo stdin, sem sessão nenhuma. */
function guardaSemVaga(cen, modo, { token, tool, input }) {
  const dist = join(cen.base, `dist-${modo}`);
  if (!existsSync(dist)) {
    cpSync(join(GATES, 'dist'), dist, { recursive: true });
    if (modo === 'ausente') rmSync(join(dist, 'vaga.js'));
    else writeFileSync(join(dist, 'vaga.js'), "throw new Error('vaga.js corrompido');\n");
  }
  const r = spawnSync(process.execPath, [join(dist, 'guarda.js')], {
    cwd: cen.repo, encoding: 'utf8', env: cen.env({ token }),
    input: JSON.stringify({ tool_name: tool, tool_input: input, permission_mode: 'default', session_id: `g5-${process.pid}-${++nGuarda}`, cwd: cen.repo }),
  });
  const j = r.stdout.trim() === '' ? {} : JSON.parse(r.stdout);
  return { rc: r.status, decisao: j.hookSpecificOutput?.permissionDecision, motivo: j.hookSpecificOutput?.permissionDecisionReason ?? '', stdout: r.stdout };
}

test('guarda-sem-vaga-js: com token, `vaga.js` ausente ou que lança na carga nega (só leitura passa); sem token a guarda segue inteira, sem carregá-lo', async () => {
  await caso(async (cen) => {
    const token = novoToken();
    const escreve = { file_path: join(cen.repo, 'x.txt'), content: 'x' };
    for (const modo of ['ausente', 'lanca']) {
      for (const [tool, input] of [['Write', escreve], ['Edit', { file_path: join(cen.repo, 'a'), old_string: 'x', new_string: 'y' }], ['Agent', { subagent_type: 'general-purpose', prompt: 'p' }], ['Bash', { command: 'vercel --prod' }], ['mcp__x__y', {}]]) {
        const r = guardaSemVaga(cen, modo, { token, tool, input });
        assert.equal(r.rc, 0, `${modo} ${tool}`);
        assert.equal(r.decisao, 'deny', `${modo} ${tool}: ${r.stdout.slice(0, 200)}`);
        assert.match(r.motivo, SO_LEITURA, `${modo} ${tool}`);
        assert.doesNotMatch(r.motivo, new RegExp(token));
      }
      for (const [tool, input] of [['Read', { file_path: join(cen.repo, 'README.md') }], ['Grep', { pattern: 'x' }], ['Bash', { command: 'pwd' }]]) {
        const r = guardaSemVaga(cen, modo, { token, tool, input });
        assert.notEqual(r.decisao, 'deny', `${modo} ${tool}: a leitura passa sem carregar a vaga`);
      }
      // sem token: nada muda, e o `vaga.js` ruim nunca é carregado (se fosse, a guarda cairia sem decisão)
      for (const [tool, input, esperado] of [['Write', escreve, undefined], ['Agent', { subagent_type: 'general-purpose', prompt: 'p' }, undefined], ['Bash', { command: 'vercel --prod' }, 'ask']]) {
        const r = guardaSemVaga(cen, modo, { token: undefined, tool, input });
        assert.equal(r.rc, 0, `${modo} sem token ${tool}`);
        assert.equal(r.decisao, esperado, `${modo} sem token ${tool}: ${r.stdout.slice(0, 200)}`);
      }
      for (const t of ['', '   ']) {
        const r = guardaSemVaga(cen, modo, { token: undefined, tool: 'Bash', input: { command: 'vercel --prod' } });
        assert.equal(r.decisao, 'ask', `token ${JSON.stringify(t)} é sem token`);
      }
    }
  });
});

// ── pausa: a cópia não deixa registro no repositório ──────────────────────────────────────────────────────────────────────────────

test('pausa-copia-nao-registra: sob `.harness/PAUSAR` a cópia é negada e não grava `loop.pausa`; a dona é negada e grava', async () => {
  await caso(async (cen) => {
    const { D, token } = await dona(cen);
    const C = cen.claude('claude-c1');
    mkdirSync(join(cen.repo, '.harness'), { recursive: true });
    writeFileSync(join(cen.repo, '.harness', 'PAUSAR'), '');
    const MSG = 'pausado: /gabarito retomar';
    const linhas = () => eventosDe(cen.repo).flatMap((e) => e.texto.split('\n').filter(Boolean)).map((l) => JSON.parse(l)).filter((e) => e.tipo === 'loop.pausa');
    const agente = { subagent_type: 'general-purpose', prompt: 'p' };
    const rc = await guardar(cen, C, token, 'Agent', agente);
    assert.equal(rc.decisao, 'deny');
    assert.equal(rc.motivo, MSG, 'a pausa vem primeiro (a ordem do plano)');
    assert.equal(linhas().length, 0, 'a cópia não deixa registro');
    const rd = await guardar(cen, D, token, 'Agent', agente);
    assert.equal(rd.motivo, MSG);
    assert.equal(linhas().length, 1, 'a dona segue registrando');
    assert.equal(linhas()[0].dados.negado, 'Agent');
    // sem token (sessão comum): registra como sempre
    const S = cen.claude('claude-s2');
    await guardar(cen, S, undefined, 'Agent', agente);
    assert.equal(linhas().length, 2, 'sem token registra');
  });
});

// ── a costura real: hooks/session-card.sh, filho da sessão ─────────────────────────────────────────────────────────────────────────

test('costura-session-card: `hooks/session-card.sh` real, filho da sessão, com token: a posse leva o pid da sessão, a dona escreve e a cópia é recusada no cartão e na guarda', async () => {
  await caso(async (cen) => {
    const token = reservar(cen);
    const D = cen.claude('claude-d1');
    const C = cen.claude('claude-c1');
    const SCRIPT = join(PLUGIN, 'hooks', 'session-card.sh');
    // o bash do hook é filho DIRETO da sessão (o `$PPID` dele é o pid dela); o `GABARITO_PID_RAIZ` é do próprio script, nunca posto à mão
    const real = async (S, sessao, origem) => {
      const env = cen.env({ token });
      assert.equal(env.GABARITO_PID_RAIZ, undefined, 'o pid raiz não é posto pelo teste');
      const r = await S.exec({ cmd: 'bash', args: [SCRIPT], cwd: cen.repo, env, input: JSON.stringify({ session_id: sessao, source: origem }) });
      assert.equal(r.rc, 0, r.err);
      return r.out.trim() === '' ? null : JSON.parse(r.out);
    };
    const escreve = { file_path: join(cen.repo, 'x.txt'), content: 'x' };

    const jd = await real(D, 'dona1111-aaaa', 'startup');
    assert.match(jd.hookSpecificOutput.additionalContext, /^GABARITO/, 'a dona recebe o cartão');
    const posse = posseDe(cen, token);
    assert.equal(posse.pid, D.pid, 'a posse leva o pid da sessão, não o do bash do hook');
    assert.equal(posse.inicio, V.inicioDoProcesso(D.pid));
    assert.equal(posse.sessao, 'dona1111-aaaa');
    assert.equal((await guardar(cen, D, token, 'Write', escreve)).decisao, undefined, 'a dona escreve');

    const jc = await real(C, 'dona1111-aaaa', 'startup'); // outro processo, a mesma conversa
    assert.match(jc.hookSpecificOutput.additionalContext.split('\n')[0], /^sessão recusada: a vaga vaga-a já tem dona; encerre$/, 'a cópia é recusada no cartão');
    const depois = posseDe(cen, token);
    assert.deepEqual([depois.pid, depois.inicio], [D.pid, posse.inicio], 'a posse da dona não mudou');
    const rg = await guardar(cen, C, token, 'Write', escreve);
    assert.equal(rg.decisao, 'deny', 'a cópia é negada na guarda');
    assert.match(rg.motivo, SO_LEITURA);
    assert.equal((await guardar(cen, D, token, 'Write', escreve)).decisao, undefined, 'a dona segue escrevendo');
  });
});
