// GM-31 T5 (REQ-SES-1): a cópia (sessão de vaga sem posse) não grava nada pelo Stop, nem pelo mod, e todas as camadas leem a mesma tabela de identidade.
// Sessão real nunca: dona e cópia são processos node com nome `claude-*` (link para o node), com teto de vida; guarda, cartão, Stop e ponte do mod rodam como filhos delas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { montar } from './_adaptador-helpers.mjs';
import { codigoPonte } from '../dist/pouso.js';
import * as V from '../dist/vaga.js';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const GUARDA = join(GATES, 'dist', 'guarda.js');
const CARTAO = join(GATES, 'scripts', 'cartao-sessao.mjs');
const STOP = join(GATES, 'scripts', 'stop-loop.mjs');
const PLUGIN = join(GATES, '..');
const URL_DIARIO = pathToFileURL(join(GATES, 'dist', 'diario.js')).href;
const SO_LEITURA = /sessão de vaga sem posse/;
const SEM_POSSE = /sem posse/;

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

const PLANO = { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }] };

function cenario() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm31-t5s-')));
  const cen = {
    base, estado: join(base, 'estado'), bin: join(base, 'bin'), home: join(base, 'home'), servidor: join(base, 'servidor.mjs'), conta: join(base, 'conta'),
    plugin: join(base, 'plugin'), sessoes: [], repo: montar({ branch: 'wt/GM-10-8' }),
  };
  for (const d of [cen.estado, cen.bin, cen.home, cen.conta, join(cen.plugin, '.claude-plugin'), join(cen.repo, '.harness', 'entregas', 'GM-10')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(cen.plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'gabarito-mestre', version: '1.1.0' }));
  writeFileSync(join(cen.repo, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify(PLANO));
  writeFileSync(cen.servidor, SERVIDOR);
  cen.claude = (nome) => new Claude(cen, nome);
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

function reservar(cen, token = novoToken()) {
  const r = V.mudarReserva('vaga-a', { GABARITO_ESTADO_DIR: cen.estado }, () => ({
    token, nome: 'GM-99 validação', entrega: 'GM-99', em: Date.now(), prazo: Date.now() + 600000, tentativas: 1, ids: [],
    regente: { sessao: 'regente-1', pid: process.pid, inicio: V.inicioDoProcesso(process.pid), entrega: 'GM-99', repo: cen.repo, conta: cen.conta },
  }));
  assert.equal(r.ok && r.mudou, true);
  return token;
}

const json = (txt) => (txt.trim() === '' ? null : JSON.parse(txt));

async function cartao(cen, S, token, sessao, origem, extra = {}) {
  const r = await S.exec({
    args: [CARTAO, '--hook', '--root', cen.repo, '--plugin-root', cen.plugin, '--agora', '2026-12-18T12:00:00Z'], cwd: cen.repo,
    env: cen.env({ token, extra: { GABARITO_PID_RAIZ: String(S.pid), ...extra } }), input: JSON.stringify({ session_id: sessao, source: origem }),
  });
  assert.equal(r.rc, 0, r.err);
  return json(r.out);
}

let nGuarda = 0;
async function escrever(cen, S, token, extra = {}) {
  const r = await S.exec({
    args: [GUARDA], cwd: cen.repo, env: cen.env({ token, extra }),
    input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: join(cen.repo, 'x.txt'), content: 'x' }, permission_mode: 'default', session_id: `s5-${process.pid}-${++nGuarda}`, cwd: cen.repo }),
  });
  assert.equal(r.rc, 0, r.err);
  const j = json(r.out);
  return { decisao: j?.hookSpecificOutput?.permissionDecision, motivo: j?.hookSpecificOutput?.permissionDecisionReason ?? '' };
}

async function parar(cen, S, token, extra = {}) {
  const r = await S.exec({
    args: [STOP], cwd: cen.repo, env: cen.env({ token, extra }), input: JSON.stringify({ session_id: 'S1', cwd: cen.repo, background_tasks: [] }),
  });
  assert.equal(r.rc, 0, r.err);
  return { rc: r.rc, json: json(r.out), stdout: r.out, stderr: r.err };
}

async function ponte(cen, S, token, extra = {}) {
  const r = await S.exec({
    args: ['--input-type=module', '-e', codigoPonte(URL_DIARIO)], cwd: cen.repo, env: cen.env({ token, extra }),
    input: JSON.stringify({ op: 'dir', cwd: cen.repo, sessao: 'p5-1' }),
  });
  assert.equal(r.rc, 0, r.err);
  return JSON.parse(r.out);
}

/** Tudo o que há em `.harness` (caminho relativo → bytes): o diário, o contador do Stop e o resto. */
function fotografia(raiz) {
  const dir = join(raiz, '.harness');
  const out = {};
  const anda = (d) => {
    for (const nome of readdirSync(d)) {
      const p = join(d, nome);
      if (statSync(p).isDirectory()) anda(p);
      else out[p.slice(dir.length)] = readFileSync(p, 'utf8');
    }
  };
  if (existsSync(dir)) anda(dir);
  return out;
}

async function dona(cen, { sessao = 'dona1111-aaaa', nome = 'claude-d1' } = {}) {
  const token = reservar(cen);
  const D = cen.claude(nome);
  const j = await cartao(cen, D, token, sessao, 'startup');
  assert.match(j.hookSpecificOutput.additionalContext, /^GABARITO/, 'a dona recebe o cartão');
  return { D, token, sessao };
}

/** As quatro camadas de uma só vez, como filhas de `S`. */
async function quatro(cen, S, token, sessao) {
  return {
    guarda: await escrever(cen, S, token),
    cartao: await cartao(cen, S, token, sessao, 'resume'),
    stop: await parar(cen, S, token),
    ponte: await ponte(cen, S, token),
  };
}
const recusadaEmTodas = (r, rotulo) => {
  assert.equal(r.guarda.decisao, 'deny', `${rotulo}: guarda`);
  assert.match(r.guarda.motivo, SO_LEITURA, `${rotulo}: guarda`);
  assert.match(r.cartao.hookSpecificOutput.additionalContext.split('\n')[0], /^sessão recusada: a vaga vaga-a já tem dona; encerre$/, `${rotulo}: cartão`);
  assert.equal(r.stop.json.decision, undefined, `${rotulo}: o Stop da cópia nunca bloqueia`);
  assert.match(r.stop.json.systemMessage, SEM_POSSE, `${rotulo}: Stop`);
  assert.deepEqual([r.ponte.ok, r.ponte.identificada, r.ponte.recusada], [true, false, true], `${rotulo}: ponte`);
};
const donaEmTodas = (r, rotulo) => {
  assert.equal(r.guarda.decisao, undefined, `${rotulo}: guarda`);
  assert.doesNotMatch(r.cartao.hookSpecificOutput.additionalContext.split('\n')[0], /recusada/, `${rotulo}: cartão`);
  assert.equal(r.stop.json?.decision, 'block', `${rotulo}: o Stop da dona segue a regra normal`);
  assert.deepEqual([r.ponte.ok, r.ponte.identificada, r.ponte.entrega], [true, true, 'GM-10'], `${rotulo}: ponte`);
  assert.equal(r.ponte.recusada, undefined, `${rotulo}: ponte`);
};

// ── a cópia não grava pelo Stop nem pelo mod ─────────────────────────────────────────────────────────────────────────────────────

test('copia-nao-grava-pelo-stop: 4 Stops seguidos da cópia avisam e deixam o diário e o contador como estavam; o da dona conta e bloqueia', async () => {
  await caso(async (cen) => {
    const { D, token } = await dona(cen);
    const C = cen.claude('claude-c1');
    const antes = fotografia(cen.repo);
    for (let i = 1; i <= 4; i++) {
      const r = await parar(cen, C, token);
      assert.equal(r.json.decision, undefined, `Stop ${i}: nunca bloqueia`);
      assert.match(r.json.systemMessage, SEM_POSSE, `Stop ${i}`);
      assert.doesNotMatch(r.stdout, new RegExp(token), 'o token nunca sai');
    }
    assert.deepEqual(fotografia(cen.repo), antes, 'nada gravado: diário, contador e marcadores com os mesmos bytes');
    assert.equal(existsSync(join(cen.repo, '.harness', 'stop-contador.json')), false, 'não conta');
    assert.doesNotMatch(Object.entries(fotografia(cen.repo)).filter(([k]) => /events\./.test(k)).map(([, v]) => v).join('\n'), /loop\.parar/, 'nenhum loop.parar');
    // a dona, no mesmo repositório: bloqueia, conta, e no 3º Stop sem progresso grava `loop.parar`
    const d1 = await parar(cen, D, token);
    assert.equal(d1.json.decision, 'block');
    assert.equal(existsSync(join(cen.repo, '.harness', 'stop-contador.json')), true, 'a dona conta');
    await parar(cen, D, token);
    await parar(cen, D, token);
    const terceira = await parar(cen, D, token); // a linha de base e 3 sem progresso: o mesmo que a cópia teria gravado em 4 Stops
    assert.match(terceira.json.systemMessage, /Gravei loop\.parar/);
    const diario = Object.entries(fotografia(cen.repo)).filter(([k]) => /events\./.test(k)).map(([, v]) => v).join('\n');
    assert.match(diario, /loop\.parar/, 'a dona grava o que a cópia não gravou');
  });
});

test('copia-sem-loop-no-mod: a ponte do mod, na cópia, devolve entrega não identificada e recusada; na dona, a entrega', async () => {
  await caso(async (cen) => {
    const { D, token } = await dona(cen);
    const C = cen.claude('claude-c1');
    const c = await ponte(cen, C, token);
    assert.deepEqual(c, { ok: true, raiz: cen.repo, identificada: false, recusada: true });
    const d = await ponte(cen, D, token);
    assert.equal(d.ok, true);
    assert.equal(d.identificada, true);
    assert.equal(d.entrega, 'GM-10');
    assert.equal(d.recusada, undefined);
    // sem token: a ponte segue como sempre, sem ler a vaga
    const sem = await ponte(cen, C, undefined);
    assert.equal(sem.identificada, true);
    assert.equal(sem.recusada, undefined);
  });
});

test('dona-tem-loop-no-mod: a ponte da dona (que não vê CLAUDE_PID, M2-B) acha a sessão pelo ancestral claude mais próximo', async () => {
  await caso(async (cen) => {
    const { D, token } = await dona(cen);
    const d = await ponte(cen, D, token, { CLAUDE_PID: '1' }); // a variável de outro processo não vale
    assert.equal(d.identificada, true);
    const outra = cen.claude('claude-o1');
    const o = await ponte(cen, outra, token, { CLAUDE_PID: String(D.pid) }); // CLAUDE_PID da dona numa cópia: vale o ancestral mais próximo
    assert.equal(o.recusada, true);
    assert.equal(o.identificada, false);
  });
});

test('copia-com-a-mesma-sessao: dona viva e cópia em outro processo, mesmo sessionId: a cópia é recusada nas quatro camadas e a dona passa nas quatro logo depois', async () => {
  await caso(async (cen) => {
    const { D, token, sessao } = await dona(cen);
    const C = cen.claude('claude-c1');
    const posse = readFileSync(join(cen.estado, readdirSync(cen.estado).find((n) => /\.posse\./.test(n))), 'utf8');
    const antes = fotografia(cen.repo);
    recusadaEmTodas(await quatro(cen, C, token, sessao), 'cópia');
    assert.equal(readFileSync(join(cen.estado, readdirSync(cen.estado).find((n) => /\.posse\./.test(n))), 'utf8'), posse, 'a cópia não mexe na posse');
    assert.deepEqual(Object.keys(fotografia(cen.repo)).sort(), Object.keys(antes).sort(), 'a cópia não cria arquivo no repositório');
    donaEmTodas(await quatro(cen, D, token, sessao), 'dona');
  });
});

test('retomada-depois-de-recusa: a dona morre, o mesmo sessionId volta em outro processo: recusado até o hook de início, e depois trabalha em todas', async () => {
  await caso(async (cen) => {
    const { D, token, sessao } = await dona(cen);
    await D.encerrar();
    const E = cen.claude('claude-e1');
    const guarda = await escrever(cen, E, token);
    const stop = await parar(cen, E, token);
    const ponteAntes = await ponte(cen, E, token);
    assert.equal(guarda.decisao, 'deny', 'antes do hook a retomada ainda não é dona');
    assert.match(stop.json.systemMessage, SEM_POSSE);
    assert.equal(ponteAntes.recusada, true);
    // o hook de início da retomada (resume) a reconhece pela conversa e pelo processo anterior morto
    const j = await cartao(cen, E, token, sessao, 'resume');
    assert.doesNotMatch(j.hookSpecificOutput.additionalContext.split('\n')[0], /recusada/);
    const p = V.lerPosseDoToken(cen.estado, 'vaga-a', token);
    assert.deepEqual([p.pid, p.sessao, p.id], [E.pid, sessao, 'dona1111']);
    donaEmTodas(await quatro(cen, E, token, sessao), 'retomada');
    // e uma conversa estranha em outro processo, com a retomada viva, segue recusada
    const F = cen.claude('claude-f1');
    recusadaEmTodas(await quatro(cen, F, token, 'estranha5-eeee'), 'estranha');
  });
});

test('estado-relativo-nega-nas-quatro-camadas: pasta de estado relativa, HOME relativo ou nenhuma variável, com token: pasta ilegível, sem hook caindo', async () => {
  await caso(async (cen) => {
    const { D, token, sessao } = await dona(cen);
    for (const extra of [{ GABARITO_ESTADO_DIR: 'rel/estado' }, { GABARITO_ESTADO_DIR: '', HOME: 'rel/home' }, { GABARITO_ESTADO_DIR: '', HOME: '' }]) {
      const g = await escrever(cen, D, token, extra);
      assert.equal(g.decisao, 'deny', JSON.stringify(extra));
      assert.match(g.motivo, SO_LEITURA);
      const c = await cartao(cen, D, token, sessao, 'resume', extra);
      assert.match(c.hookSpecificOutput.additionalContext.split('\n')[0], /^sessão recusada: a vaga vaga-a já tem dona; encerre$/, JSON.stringify(extra));
      const s = await parar(cen, D, token, extra);
      assert.equal(s.json.decision, undefined, JSON.stringify(extra));
      assert.match(s.json.systemMessage, SEM_POSSE);
      const p = await ponte(cen, D, token, extra);
      assert.deepEqual([p.ok, p.identificada, p.recusada], [true, false, true], JSON.stringify(extra));
    }
    // sem token as quatro camadas seguem como sempre, mesmo com a pasta de estado torta
    const S = cen.claude('claude-s1');
    const torta = { GABARITO_ESTADO_DIR: 'rel/estado' };
    assert.equal((await escrever(cen, S, undefined, torta)).decisao, undefined);
    const c = await cartao(cen, S, undefined, 'sem-vaga-1', 'startup', torta);
    assert.match(c.hookSpecificOutput.additionalContext, /^GABARITO/);
    assert.doesNotMatch(c.hookSpecificOutput.additionalContext, /recusada/);
    assert.equal((await parar(cen, S, undefined, torta)).json?.decision, 'block');
    const p = await ponte(cen, S, undefined, torta);
    assert.equal(p.identificada, true);
    assert.equal(p.recusada, undefined);
  });
});

// ── com token e sem `dist/vaga.js` não há como confirmar a posse: vale sem posse, em todas as camadas ───────────────────────────────────

test('sem-vaga-js-com-token-vale-sem-posse: cartão, Stop e ponte tratam a falta do módulo como recusa; sem token seguem como sempre', async () => {
  await caso(async (cen) => {
    const { D, token, sessao } = await dona(cen);
    // uma cópia do gates sem `dist/vaga.js` (o cartão e o Stop carregam o módulo por `import()`, e só quando há token)
    const copia = join(cen.base, 'gates-sem-vaga');
    for (const d of ['scripts', 'lib', 'dist']) cpSync(join(GATES, d), join(copia, d), { recursive: true, filter: (src) => !/[\\/]dist[\\/]vaga\.js$/.test(src) });
    assert.equal(existsSync(join(copia, 'dist', 'vaga.js')), false);
    const cartaoCopia = await D.exec({
      args: [join(copia, 'scripts', 'cartao-sessao.mjs'), '--hook', '--root', cen.repo, '--plugin-root', cen.plugin, '--agora', '2026-12-18T12:00:00Z'], cwd: cen.repo,
      env: cen.env({ token, extra: { GABARITO_PID_RAIZ: String(D.pid) } }), input: JSON.stringify({ session_id: sessao, source: 'resume' }),
    });
    assert.equal(cartaoCopia.rc, 0, cartaoCopia.err);
    const c = JSON.parse(cartaoCopia.out);
    assert.equal(c.hookSpecificOutput.additionalContext.split('\n')[0], 'sessão recusada: a vaga vaga-a já tem dona; encerre');
    assert.match(c.hookSpecificOutput.additionalContext, /motivo: vaga_indisponivel/);
    const antes = fotografia(cen.repo);
    for (let i = 0; i < 4; i++) {
      const s = await D.exec({ args: [join(copia, 'scripts', 'stop-loop.mjs')], cwd: cen.repo, env: cen.env({ token }), input: JSON.stringify({ session_id: 'S1', cwd: cen.repo, background_tasks: [] }) });
      assert.equal(s.rc, 0, s.err);
      const j = JSON.parse(s.out);
      assert.equal(j.decision, undefined);
      assert.match(j.systemMessage, SEM_POSSE);
    }
    assert.deepEqual(fotografia(cen.repo), antes, 'o Stop sem o módulo não grava nada');
    // a ponte com a URL de um `vaga.js` que não existe
    const r = await D.exec({
      args: ['--input-type=module', '-e', codigoPonte(URL_DIARIO, undefined, undefined, undefined, undefined, undefined, undefined, pathToFileURL(join(copia, 'dist', 'vaga.js')).href)], cwd: cen.repo,
      env: cen.env({ token }), input: JSON.stringify({ op: 'dir', cwd: cen.repo, sessao: 'p5-1' }),
    });
    assert.deepEqual(JSON.parse(r.out), { ok: true, raiz: cen.repo, identificada: false, recusada: true });
    // sem token o módulo nem é procurado: o Stop e a ponte seguem como sempre
    const semToken = await D.exec({ args: [join(copia, 'scripts', 'stop-loop.mjs')], cwd: cen.repo, env: cen.env({}), input: JSON.stringify({ session_id: 'S2', cwd: cen.repo, background_tasks: [] }) });
    // (na cópia sem `vaga.js` o `guarda.js` não carrega, então o resto do Stop avisa dele; o que vale aqui é que o aviso de posse não aparece)
    assert.doesNotMatch(semToken.out, SEM_POSSE);
    assert.equal(semToken.rc, 0, semToken.err);
    const p = await D.exec({
      args: ['--input-type=module', '-e', codigoPonte(URL_DIARIO, undefined, undefined, undefined, undefined, undefined, undefined, pathToFileURL(join(copia, 'dist', 'vaga.js')).href)], cwd: cen.repo,
      env: cen.env({}), input: JSON.stringify({ op: 'dir', cwd: cen.repo, sessao: 'p5-1' }),
    });
    assert.equal(JSON.parse(p.out).identificada, true);
  });
});
