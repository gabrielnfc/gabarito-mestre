// GM-31 T4 (REQ-SES-1): vaga: reserva por gerações, posse, identidade, abrir, fechar, recuperar e assumir.
// SESSÃO REAL NUNCA: todo teste põe `test/fixtures/gm31/claude` em primeiro no PATH, com FAKE_CLAUDE_DIR e GABARITO_ESTADO_DIR temporários.
// Processo aberto aqui tem teto de vida e é encerrado pelo teste, pelo pid. Nunca por nome.
// O arquivo é também o runner: com GM31_RUNNER=1 ele roda 1 operação (GM31_OP) como processo real e imprime o resultado em JSON.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ESTE = fileURLToPath(import.meta.url);
const GATES = join(dirname(ESTE), '..');
const FAKE_BIN = join(GATES, 'test/fixtures/gm31');
const VAGA_JS = join(GATES, 'dist/vaga.js');
const urlDe = (p) => pathToFileURL(p).href;

function lerDiarioDoTeste(dir) {
  let nomes;
  try { nomes = readdirSync(dir); } catch { return []; }
  return nomes.filter((n) => /^events\..+\.jsonl$/.test(n)).sort().flatMap((n) => readFileSync(join(dir, n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
}

/** Como a leitura estrita do `loop.mjs`: linha torta é `diario_ilegivel`, nunca uma lista menor. */
function lerDiarioEstritoDoTeste(Falha, dir) {
  try { return lerDiarioDoTeste(dir); } catch { throw new Falha('diario_ilegivel', 'diário ilegível'); }
}

// ── o runner ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function modoRunner() {
  const op = JSON.parse(process.env.GM31_OP);
  class Falha extends Error {
    constructor(erro, mensagem, extra = {}, rc = 1) { super(mensagem); this.erro = erro; this.extra = extra; this.rc = rc; }
  }
  let out;
  try {
    const v = await import(urlDe(VAGA_JS));
    const lv = await import(urlDe(join(GATES, 'scripts/loop-vaga.mjs')));
    const { append } = await import(urlDe(join(GATES, 'dist/diario.js')));
    const cfg = op.cfg ?? {};
    // ganchos de teste (todos opcionais): `timeoutBg` (ms) encurta o teto do `claude --bg`; `barreira` (instante) segura a 2ª leitura do relógio, que no `abrir`
    // vem depois da conferência do teto e antes de reservar; `trocar` troca a reserva da vaga logo depois da 1ª chamada de `agents` (quando 'agents') ou de `--bg` (quando 'bg')
    // `agentsFalha: {vezes, quando}`: depois do `--bg`, `vezes` leituras de `agents` saem com rc 1 (`null` = para sempre); `quando: 'confirmar'` falha só a 2ª leitura feita com a posse já gravada
    // (a do `confirmar`, depois da do laço); `encherTeto` (n): na 2ª leitura do relógio
    // acrescenta n aberturas recentes ao registro da máquina (outro processo que gastou o teto entre a conferência e a reserva)
    let leituras = 0;
    let trocou = false;
    let abriuBg = false;
    let falhas = cfg.agentsFalha === undefined ? 0 : cfg.agentsFalha.vezes ?? Infinity;
    let comPosse = 0;
    const posseGravada = () => {
      const l = v.lerReserva(process.env.GABARITO_ESTADO_DIR, 'vaga-a');
      return l !== null && l !== 'ilegivel' && v.ocupada(l.reserva) && v.lerPosseDoToken(process.env.GABARITO_ESTADO_DIR, 'vaga-a', l.reserva.token) !== null;
    };
    const rodar = async (cmd, args, o) => {
      // GM-33 T26: o `osascript` NUNCA roda de verdade (abriria aba na tela do dono): o runner só registra a chamada e responde `cfg.osascript` (ou nunca responde, com `osascriptPendura`)
      if (cmd === 'osascript') {
        appendFileSync(join(process.env.FAKE_CLAUDE_DIR, 'osascript.jsonl'), `${JSON.stringify({ args, timeoutMs: o?.timeoutMs ?? null })}\n`);
        if (cfg.osascriptPendura === true) return await new Promise(() => { /* nunca responde */ });
        return cfg.osascript ?? { rc: 0, stdout: 'ok\n', stderr: '' };
      }
      if (args[0] === 'agents' && abriuBg && falhas > 0 && (cfg.agentsFalha.quando !== 'confirmar' || (posseGravada() && ++comPosse === 2))) { falhas--; return { rc: 1, stdout: '', stderr: 'erro' }; }
      if (args.includes('--bg')) abriuBg = true;
      const r = await lv.rodarProcesso(cmd, args, cfg.timeoutBg === undefined ? o : { ...o, timeoutMs: cfg.timeoutBg });
      if (cfg.trocar !== undefined && !trocou && (cfg.trocar.quando === 'bg' ? args.includes('--bg') : args[0] === 'agents')) {
        trocou = true;
        v.mudarReserva(cfg.trocar.apelido, process.env, () => cfg.trocar.reserva);
      }
      return r;
    };
    const deps = {
      c: op.c,
      gravar: (c, _plano, tipo, dados) => {
        const r = append(c.dirEntrega, c.sessao, { ts: new Date().toISOString(), autor: 'teste', sessao: c.sessao, agente: 'orquestrador', tipo, dados });
        if (!r.ok || r.gravado !== 'evento') throw new Falha('evento_nao_gravado', `${tipo}: ${r.erro ?? r.gravado}`);
      },
      lerDiarioEstrito: (dir) => lerDiarioEstritoDoTeste(Falha, dir), Falha, rodar, env: process.env,
      agora: () => {
        if (cfg.encherTeto !== undefined && ++leituras === 2) appendFileSync(join(process.env.GABARITO_ESTADO_DIR, 'aberturas.jsonl'), `${Array.from({ length: cfg.encherTeto }, () => JSON.stringify({ em: Date.now() })).join('\n')}\n`);
        if (cfg.trocarNoAgora !== undefined && ++leituras === 2) v.mudarReserva(cfg.trocarNoAgora.apelido, process.env, () => cfg.trocarNoAgora.reserva);
        if (cfg.barreira !== undefined && ++leituras === 2) while (Date.now() < cfg.barreira) { /* espera todos chegarem */ } return Date.now(); },
      prazoMorte: cfg.prazoMorte, esperaPosse: cfg.esperaPosse, passo: cfg.passo, prazoAba: cfg.prazoAba, nomesDePessoa: cfg.pessoas ?? [],
    };
    switch (op.op) {
      case 'vaga': out = await lv.vaga(deps, op.pos, op.flags ?? {}); break;
      case 'sessao': out = await lv.sessao(deps, op.pos, op.flags ?? {}); break;
      case 'exigir': lv.exigirPosse(process.env, Falha); out = { ok: true }; break;
      case 'situacao': out = { situacao: v.situacaoDaVaga({ env: process.env, sessao: op.sessao }), pode: v.podeTrabalhar(process.env) }; break;
      case 'processo': out = { proc: v.processoDaSessao(process.env), ppid: process.ppid }; break;
      case 'tomar': out = v.tomarOuRenovarPosse({ env: process.env, sessao: op.sessao, origem: op.origem, pid: op.pid ?? v.processoDaSessao(process.env).pid }); break;
      case 'renovar': out = { mudadas: v.renovarRegente({ env: process.env, sessao: op.sessao, pid: op.pid ?? v.processoDaSessao(process.env).pid }) }; break;
      case 'inicio': out = { inicio: v.inicioDoProcesso(op.pid) }; break;
      default: throw new Error(`op desconhecida ${op.op}`);
    }
  } catch (e) {
    out = { ok: false, erro: e.erro ?? 'excecao', mensagem: String(e.message), rc: e.rc ?? 1, ...(e.erro ? {} : { pilha: String(e.stack).split('\n').slice(0, 4).join(' | ') }) };
  }
  process.stdout.write(JSON.stringify(out));
}

if (process.env.GM31_RUNNER === '1') {
  await modoRunner();
  process.exit(0);
}

const V = await import(urlDe(VAGA_JS));

// ── sessões reais (processos `claude`-nomeados) ─────────────────────────────────────────────────────────────────────────────────

const SERVIDOR = `
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
const este = process.argv[2];
const ttl = setTimeout(() => process.exit(0), 100000);
const WRAP = "const r=require('node:child_process').spawnSync(process.execPath,[process.argv[1]],{env:process.env,encoding:'utf8'});process.stdout.write(r.stdout);process.stderr.write(r.stderr)";
const rl = createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
rl.on('line', (l) => {
  const req = JSON.parse(l);
  const env = { ...req.env, GM31_RUNNER: '1', GM31_OP: JSON.stringify(req.op) };
  let p;
  if (req.via === 'sh') p = spawn('/bin/sh', ['-c', '"$0" "$1"; exit $?', process.execPath, este], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  else if (req.via) p = spawn('/bin/sh', ['-c', '"$0" "$@"; exit $?', req.via, '-e', WRAP, este], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  else p = spawn(process.execPath, [este], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (rc) => process.stdout.write(JSON.stringify({ rid: req.rid, rc, out, err: err.slice(0, 3000) }) + '\\n'));
});
void ttl;
`;

class Sessao {
  constructor(a, nome) {
    const link = join(a.bin2, nome);
    if (!existsSync(link)) symlinkSync(process.execPath, link);
    const servidor = join(a.base, 'servidor.mjs');
    if (!existsSync(servidor)) writeFileSync(servidor, SERVIDOR);
    this.nome = nome;
    this.p = spawn(link, [servidor, ESTE], { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: process.env.PATH } });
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
    a.sessoes.push(this);
  }

  /** Roda 1 operação do runner como filho desta sessão; devolve o JSON impresso. */
  async exec(env, op, via) {
    const rid = ++this.n;
    // o teto do runner (90 s) fica ACIMA do prazo de posse do produto (60 s, ESPERA_POSSE_MS): abertura_incerta do produto sai como erro dele, nunca como "runner sem resposta"
    const r = await new Promise((ok, falha) => {
      const t = setTimeout(() => falha(new Error(`runner sem resposta: ${JSON.stringify(op).slice(0, 200)}`)), 90000);
      this.pendentes.set(rid, (x) => { clearTimeout(t); ok(x); });
      this.p.stdin.write(`${JSON.stringify({ rid, env, op, via })}\n`);
    });
    try { return JSON.parse(r.out); } catch { throw new Error(`runner sem JSON (rc ${r.rc}): ${r.out.slice(0, 300)} ${r.err.slice(0, 600)}`); }
  }

  async encerrar() {
    if (!this.vivo) return;
    try { process.kill(this.pid, 'SIGTERM'); } catch { /* já saiu */ }
    await this.saiu;
  }
}

// ── o ambiente de cada teste ────────────────────────────────────────────────────────────────────────────────────────────────

const GIT_ENV = () => ({ PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' });
function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: GIT_ENV() });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
}

function primeiroNoPath(nome, path) {
  for (const d of path.split(':')) {
    const p = join(d, nome);
    try { if (statSync(p).isFile()) return p; } catch { /* próximo */ }
  }
  return null;
}

/**
 * `ps` falso, na pasta `psdir` (só vale com ela na frente do PATH; o código passa só PATH ao `ps`, então a configuração vem de arquivos ao lado do script):
 * `sem_nomes` (os nomes saem trocados por `x`: nenhum ancestral parece `claude`), `falha` (a linha de um pid sai torta na tabela, mesmo que ele já tenha morrido: a leitura dele falha) e `log` (caminho onde registrar cada chamada).
 */
function psFalso(a) {
  const p = join(a.psDir, 'ps');
  writeFileSync(p, `#!/bin/sh
D=$(dirname "$0")
if [ -f "$D/log" ]; then echo "$*" >> "$(cat "$D/log")"; fi
if [ -f "$D/falha" ]; then F=$(cat "$D/falha"); case "$*" in *"-A"*) /bin/ps "$@" | awk -v F="$F" '$1==F{v=1; print $1, $2, "??"; next} {print} END{if(!v) print F, 1, "??"}'; exit 0;; esac; fi
if [ -f "$D/sem_nomes" ]; then case "$*" in *"-A"*) /bin/ps "$@" | awk '{print $1, $2, $3, $4, $5, $6, $7, "x"}'; exit 0;; esac; fi
exec /bin/ps "$@"
`, { mode: 0o755 });
}
const psCfg = (a, nome, valor) => writeFileSync(join(a.psDir, nome), String(valor));

function novoAmbiente() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm31-t4-')));
  const a = {
    base, estado: join(base, 'estado'), fake: join(base, 'fake'), conta: join(base, 'conta'), home: join(base, 'home'), bin2: join(base, 'bin'),
    psDir: join(base, 'psdir'), clone: join(base, 'clone'), regRaiz: join(base, 'regente'), sessoes: [], extras: [],
  };
  for (const d of [a.estado, a.fake, a.conta, a.home, a.bin2, a.psDir]) mkdirSync(d, { recursive: true });
  for (const d of [a.clone, a.regRaiz]) {
    mkdirSync(d);
    git(d, 'init', '-q', '-b', 'main');
    mkdirSync(join(d, '.harness/entregas/GM-99'), { recursive: true });
  }
  psFalso(a);
  writeFileSync(join(a.fake, 'modo'), 'normal');
  a.c = { cwd: a.regRaiz, raiz: a.regRaiz, entrega: 'GM-99', dirEntrega: join(a.regRaiz, '.harness/entregas/GM-99'), sessao: 'loop' };
  /** O ambiente de um runner: PATH com o `claude` falso na frente (e o `ps` falso antes dele, se pedido). */
  a.env = (extra = {}, { ps = false } = {}) => {
    const path = [...(ps ? [a.psDir] : []), FAKE_BIN, process.env.PATH].join(':');
    assert.equal(primeiroNoPath('claude', path), join(FAKE_BIN, 'claude'), 'o primeiro claude do PATH tem de ser o falso: sessão real nunca em teste');
    return {
      PATH: path, HOME: a.home, TMPDIR: a.base, GABARITO_ESTADO_DIR: a.estado, FAKE_CLAUDE_DIR: a.fake, FAKE_VAGA_JS: VAGA_JS, FAKE_TTL_MS: '60000',
      CLAUDE_CONFIG_DIR: a.conta, CLAUDE_CODE_SESSION_ID: 'regente-1',
      // só para a prova da corrida (GM-35 T1): o atraso que o chamador pôs no ambiente chega ao falso
      ...(process.env.FAKE_ATRASO_GRAVAR_MS === undefined ? {} : { FAKE_ATRASO_GRAVAR_MS: process.env.FAKE_ATRASO_GRAVAR_MS }), ...extra,
    };
  };
  a.estadoEnv = { GABARITO_ESTADO_DIR: a.estado };
  a.modo = (m) => writeFileSync(join(a.fake, 'modo'), m);
  a.limpar = async () => {
    const pids = new Set(a.extras);
    try { for (const s of JSON.parse(readFileSync(join(a.fake, 'sessoes.json'), 'utf8'))) if (s.pid) pids.add(s.pid); } catch { /* nenhuma */ }
    for (const pid of pids) {
      if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) continue; // nunca o próprio teste nem processo que não é meu
      try { process.kill(pid, 'SIGKILL'); } catch { /* já morreu */ }
    }
    for (const s of a.sessoes) { try { process.kill(s.pid, 'SIGKILL'); } catch { /* idem */ } }
    await Promise.all(a.sessoes.map((s) => s.saiu));
  };
  return a;
}

async function caso(fn) {
  const a = novoAmbiente();
  try { await fn(a); } finally { await a.limpar(); }
}

const bgCalls = (a) => lerLinhas(join(a.fake, 'argv.jsonl')).filter((x) => x.argv.includes('--bg'));
const stopCalls = (a) => lerLinhas(join(a.fake, 'argv.jsonl')).filter((x) => x.argv[0] === 'stop');
function lerLinhas(arq) { try { return readFileSync(arq, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } }
const eventos = (a) => lerDiarioDoTeste(a.c.dirEntrega);
const sessoesFalsas = (a) => { try { return JSON.parse(readFileSync(join(a.fake, 'sessoes.json'), 'utf8')); } catch { return []; } };
const semear = (a, novas) => writeFileSync(join(a.fake, 'sessoes.json'), JSON.stringify([...sessoesFalsas(a), ...novas]));
const vigente = (a, apelido = 'vaga-a') => V.lerReserva(a.estado, apelido);
const esperarAte = async (cond, ms = 15000) => { const fim = Date.now() + ms; while (Date.now() < fim) { const r = await cond(); if (r) return r; await new Promise((x) => setTimeout(x, 50)); } throw new Error('esperarAte: tempo'); };

function dorminhoco(a) {
  const p = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' });
  a.extras.push(p.pid);
  return p;
}

const registrarVaga = (a, R, flags = {}, apelido = 'vaga-a') => R.exec(a.env(), { op: 'vaga', c: a.c, pos: ['registrar', apelido], flags: { raiz: a.clone, ...flags } });
const abrirVaga = (a, R, { assunto = 'validação', cfg, env, apelido = 'vaga-a', entrega = 'GM-99', c } = {}) => R.exec(a.env(env), { op: 'sessao', c: c ?? a.c, pos: ['abrir', apelido], flags: { entrega, assunto }, cfg });
const fecharVaga = (a, R, { env, cfg, apelido = 'vaga-a' } = {}) => R.exec(a.env(env), { op: 'sessao', c: a.c, pos: ['fechar', apelido], cfg });
const cmdSessao = (a, R, sub, { env, cfg, apelido = 'vaga-a', c } = {}) => R.exec(a.env(env), { op: 'sessao', c: c ?? a.c, pos: [sub, apelido], cfg });

/** Registro direto na pasta de estado (sem o CLI): para os testes que partem de uma vaga pronta. */
function registroDireto(a, apelido = 'vaga-a') {
  assert.equal(V.criarExclusivo(V.arqRegistro(a.estado, apelido), { apelido, raiz: a.clone, conta: a.conta, recursos: [], mcp: null, em: Date.now() }), true);
}

const novoToken = () => randomBytes(24).toString('hex');

/** Reserva ocupada com a regente indicada, por mudarReserva (a mesma via do CLI). */
function reservar(a, { apelido = 'vaga-a', regente, token = novoToken(), ids = [], tentativas = 1, prazoEm = 60000, nome = 'GM-99 validação', extra = {} } = {}) {
  const reserva = {
    token, nome, entrega: 'GM-99', em: Date.now(), prazo: Date.now() + prazoEm, tentativas, ids, ...extra,
    regente: regente ?? { sessao: 'regente-1', pid: process.pid, inicio: V.inicioDoProcesso(process.pid), entrega: 'GM-99', repo: a.regRaiz, conta: a.conta },
  };
  const r = V.mudarReserva(apelido, a.estadoEnv, () => reserva);
  assert.equal(r.ok && r.mudou, true);
  return { token, reserva };
}
const regenteDe = (a, S, sessao = 'regente-1') => ({ sessao, pid: S.pid, inicio: V.inicioDoProcesso(S.pid), entrega: 'GM-99', repo: a.regRaiz, conta: a.conta });
const comToken = (token, apelido = 'vaga-a') => ({ GABARITO_VAGA: apelido, GABARITO_VAGA_TOKEN: token });

// ── dirDeEstado, criarExclusivo, identidade ──────────────────────────────────────────────────────────────────────────────────

test('dir-de-estado: XDG relativo cai no HOME; sem HOME lança; barra final de HOME e XDG', () => {
  assert.equal(V.dirDeEstado({ XDG_STATE_HOME: 'rel', HOME: '/h' }), '/h/.local/state/gabarito-mestre/vagas');
  assert.equal(V.dirDeEstado({ XDG_STATE_HOME: '/y', HOME: '/h' }), '/y/gabarito-mestre/vagas');
  assert.throws(() => V.dirDeEstado({ XDG_STATE_HOME: 'rel' }), /GABARITO_ESTADO_DIR|HOME/);
  assert.throws(() => V.dirDeEstado({}), /GABARITO_ESTADO_DIR|HOME/);
  assert.equal(V.dirDeEstado({ HOME: '/h/' }), '/h/.local/state/gabarito-mestre/vagas');
  assert.equal(V.dirDeEstado({ HOME: '/h///' }), '/h/.local/state/gabarito-mestre/vagas');
  assert.equal(V.dirDeEstado({ XDG_STATE_HOME: '/y/', HOME: '/h' }), '/y/gabarito-mestre/vagas');
  assert.throws(() => V.dirDeEstado({ GABARITO_ESTADO_DIR: 'rel/x' }), /absolut/);
});

test('criar-exclusivo: o segundo não sobrescreve e o destino nunca aparece pela metade', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gm31-ce-'));
  const alvo = join(dir, 'x.json');
  assert.equal(V.criarExclusivo(alvo, { a: 1 }), true);
  assert.equal(V.criarExclusivo(alvo, { a: 2 }), false);
  assert.deepEqual(JSON.parse(readFileSync(alvo, 'utf8')), { a: 1 });
  assert.equal(statSync(alvo).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir), ['x.json'], 'o temporário não sobra');
});

test('identidade: o mesmo processo é mesma; outro processo da mesma conversa só é retomada com a dona morta', async () => {
  const p = dorminhoco({ extras: [] });
  const ini = await esperarAte(() => V.inicioDoProcesso(p.pid));
  const reg = { sessao: 'S1', pid: p.pid, inicio: ini };
  assert.equal(V.identidade(reg, { sessao: 'S9', pid: p.pid, inicio: ini }), 'mesma', 'outra conversa no mesmo processo');
  assert.equal(V.identidade(reg, { sessao: 'S1', pid: p.pid + 1, inicio: ini }), 'outra', 'dona viva: mesma conversa em outro processo é cópia');
  assert.equal(V.identidade(reg, { sessao: 'S1', pid: p.pid, inicio: 'Mon Jan 1 00:00:00 2001' }), 'outra', 'pid reciclado: o início é outro e a dona (o pid) ainda vive');
  assert.equal(V.identidade(reg, { pid: p.pid + 1, inicio: ini }), 'outra', 'sem sessão não há retomada');
  p.kill('SIGKILL');
  await new Promise((x) => p.on('exit', x));
  assert.equal(V.identidade(reg, { sessao: 'S1', pid: 999, inicio: 'x' }), 'retomada', 'dona morta, mesma conversa');
  assert.equal(V.identidade(reg, { sessao: 'S2', pid: 999, inicio: 'x' }), 'outra', 'dona morta, outra conversa');
});

test('inicio-igual-em-outro-idioma-e-fuso', async () => {
  await caso(async (a) => {
    const p = dorminhoco(a);
    const base = await esperarAte(() => V.inicioDoProcesso(p.pid));
    const R = new Sessao(a, 'claude-r1');
    for (const extra of [{ TZ: 'Asia/Tokyo', LC_ALL: 'ja_JP.UTF-8' }, { TZ: 'America/Sao_Paulo', LANG: 'pt_BR.UTF-8', LC_ALL: 'pt_BR.UTF-8' }]) {
      assert.equal((await R.exec(a.env(extra), { op: 'inicio', pid: p.pid })).inicio, base, JSON.stringify(extra));
    }
    const cru = spawnSync('ps', ['-o', 'lstart=', '-p', String(p.pid)], { encoding: 'utf8', env: { PATH: process.env.PATH, LC_ALL: 'C', TZ: 'UTC' } }).stdout.trim().replace(/\s+/g, ' ');
    assert.equal(base, cru);
  });
});

// ── geração da reserva ───────────────────────────────────────────────────────────────────────────────────────────────────────

const livre = { livre: true };
const ocupadaCom = (ids, extra = {}) => ({
  token: novoToken(), nome: 'GM-99 x', entrega: 'GM-99', em: 1, prazo: 2, tentativas: 1, ids,
  regente: { sessao: 'r', pid: 1, inicio: 'x', entrega: 'GM-99', repo: '/r', conta: '/c' }, ...extra,
});
const arqGeracao = (dir, n) => join(dir, `vaga-a.reserva.${n}.json`);

test('geracao-apagada-nao-da-2-vencedores', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gm31-g-'));
  const env = { GABARITO_ESTADO_DIR: dir };
  // 1) a geração 1 e a 3 existem; a 2 foi apagada. Outra escritora cria a 4 no meio da nossa: a nossa 2 não é a maior e não vale.
  assert.equal(V.criarExclusivo(arqGeracao(dir, 1), livre), true);
  let chamadas = 0;
  const r = V.mudarReserva('vaga-a', env, (atual) => {
    chamadas++;
    if (chamadas === 1) V.criarExclusivo(arqGeracao(dir, 3), ocupadaCom(['outra']));
    return atual !== null && V.ocupada(atual) ? { ...atual, ids: [...atual.ids, 'nossa'] } : ocupadaCom(['nossa']);
  });
  assert.equal(r.ok && r.mudou, true);
  assert.equal(chamadas, 2, 'a 1ª tentativa perdeu: a função roda de novo sobre a vigente');
  assert.equal(r.n, 4);
  assert.equal(V.maiorGeracao(dir, 'vaga-a'), 4);
  assert.deepEqual(V.lerReserva(dir, 'vaga-a').reserva.ids, ['outra', 'nossa'], 'a 2ª tentativa partiu da geração da outra escritora');
  // 2) a geração já existe (2 pedidos ao mesmo tempo): 1 vencedor, o outro relê
  const antes = V.maiorGeracao(dir, 'vaga-a');
  let c2 = 0;
  const r2 = V.mudarReserva('vaga-a', env, (atual) => {
    c2++;
    if (c2 === 1) V.criarExclusivo(arqGeracao(dir, antes + 1), { ...atual, ids: [...atual.ids, 'rival'] });
    return { ...atual, ids: [...atual.ids, 'eu'] };
  });
  assert.equal(r2.ok && r2.mudou && r2.n === antes + 2, true);
  assert.deepEqual(V.lerReserva(dir, 'vaga-a').reserva.ids, ['outra', 'nossa', 'rival', 'eu']);
  // 3) disputa perdida 5 vezes: recusa, nunca "vitória" falsa
  const r3 = V.mudarReserva('vaga-a', env, (atual) => { V.criarExclusivo(arqGeracao(dir, V.maiorGeracao(dir, 'vaga-a') + 1), atual); return atual; });
  assert.deepEqual(r3, { ok: false, motivo: 'disputa' });
  // 4) fn devolve null: não cria geração
  const antes4 = V.maiorGeracao(dir, 'vaga-a');
  assert.deepEqual(V.mudarReserva('vaga-a', env, () => null).mudou, false);
  assert.equal(V.maiorGeracao(dir, 'vaga-a'), antes4);
});

test('reserva: vigente ilegível ou link recusa; só saem gerações com mais de 24 h e mais de 5 atrás', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gm31-p-'));
  const env = { GABARITO_ESTADO_DIR: dir };
  for (let n = 1; n <= 10; n++) V.criarExclusivo(arqGeracao(dir, n), livre);
  const velho = (Date.now() - 48 * 3600 * 1000) / 1000;
  for (const n of [1, 2, 4, 6, 7, 10]) utimesSync(arqGeracao(dir, n), velho, velho); // 1,2,4: velhas e longe; 6,7: velhas e perto; 10: a vigente
  const r = V.mudarReserva('vaga-a', env, () => ocupadaCom([]));
  assert.equal(r.n, 11);
  // vigente 11: "mais de 5 atrás" = 1..5. Só 1, 2 e 4 são velhas dentre elas; a 3 e a 5 são recentes e ficam; 6 e 7 ficam por estarem perto.
  assert.deepEqual(V.geracoes(dir, 'vaga-a'), [3, 5, 6, 7, 8, 9, 10, 11]);
  // ilegível
  writeFileSync(arqGeracao(dir, 12), '{torto');
  assert.equal(V.lerReserva(dir, 'vaga-a'), 'ilegivel');
  assert.deepEqual(V.mudarReserva('vaga-a', env, () => ocupadaCom([])), { ok: false, motivo: 'ilegivel' });
  // link como vigente
  const dir2 = mkdtempSync(join(tmpdir(), 'gm31-p2-'));
  writeFileSync(join(dir2, 'alvo'), JSON.stringify(livre), { mode: 0o600 });
  symlinkSync(join(dir2, 'alvo'), arqGeracao(dir2, 1));
  assert.equal(V.lerReserva(dir2, 'vaga-a'), 'ilegivel');
  // forma: `livre` com campo a mais, ocupada com id torto
  assert.equal(V.reservaValida({ livre: true, token: 'x' }), false);
  assert.equal(V.reservaValida(ocupadaCom(['--x'])), false);
  assert.equal(V.reservaValida(ocupadaCom(['ok-1'])), true);
});

test('clear-da-regente-durante-o-abrir: os ids e a regente nova ficam, nos dois sentidos', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gm31-c-'));
  const env = { GABARITO_ESTADO_DIR: dir };
  const p = dorminhoco({ extras: [] });
  const ini = await esperarAte(() => V.inicioDoProcesso(p.pid));
  const regente = { sessao: 'r-1', pid: p.pid, inicio: ini, entrega: 'GM-99', repo: '/r', conta: '/c' };
  assert.equal(V.criarExclusivo(join(dir, 'vaga-a.json'), { apelido: 'vaga-a' }), true);
  V.mudarReserva('vaga-a', env, () => ocupadaCom([], { regente }));
  // o `abrir` grava um id; no meio, o hook da regente renova (o `/clear`): a escrita do abrir recomeça sobre a nova
  let n = 0;
  V.mudarReserva('vaga-a', env, (atual) => {
    if (++n === 1) assert.equal(V.renovarRegente({ env, sessao: 'r-2', pid: p.pid }), 1);
    return { ...atual, ids: [...atual.ids, 'id-1'] };
  });
  let r = V.lerReserva(dir, 'vaga-a').reserva;
  assert.deepEqual(r.ids, ['id-1']);
  assert.equal(r.regente.sessao, 'r-2');
  // ao contrário: o hook renova e, no meio, o abrir grava um id; a renovação não apaga o id
  let k = 0;
  V.mudarReserva('vaga-a', env, (atual) => {
    if (++k === 1) V.mudarReserva('vaga-a', env, (x) => ({ ...x, ids: [...x.ids, 'id-2'] }));
    return { ...atual, regente: { ...atual.regente, sessao: 'r-3' } };
  });
  r = V.lerReserva(dir, 'vaga-a').reserva;
  assert.deepEqual(r.ids, ['id-1', 'id-2']);
  assert.equal(r.regente.sessao, 'r-3');
  // regente de outra conversa e outro processo: não renova
  assert.equal(V.renovarRegente({ env, sessao: 'estranha', pid: process.pid }), 0);
  assert.equal(V.lerReserva(dir, 'vaga-a').reserva.regente.sessao, 'r-3');
  p.kill('SIGKILL');
});

// ── registrar e listar ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('registrar-valida-raiz: inexistente, sem git, link e subpasta', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const semGit = join(a.base, 'semgit');
    mkdirSync(semGit);
    const link = join(a.base, 'link');
    symlinkSync(a.clone, link);
    mkdirSync(join(a.clone, 'sub'));
    for (const [raiz, erro] of [[join(a.base, 'nao-existe'), 'raiz_inexistente'], [semGit, 'raiz_sem_git'], [link, 'raiz_link'], [join(a.clone, 'sub'), 'raiz_sem_git']]) {
      const r = await registrarVaga(a, R, { raiz });
      assert.equal(r.erro, erro, JSON.stringify(r));
      assert.equal(existsSync(join(a.estado, 'vaga-a.json')), false);
    }
    const ok = await registrarVaga(a, R);
    assert.equal(ok.ok, true, JSON.stringify(ok));
    const reg = JSON.parse(readFileSync(join(a.estado, 'vaga-a.json'), 'utf8'));
    assert.deepEqual(Object.keys(reg).sort(), ['apelido', 'conta', 'em', 'mcp', 'raiz', 'recursos']);
    assert.equal(reg.raiz, a.clone);
    assert.equal(reg.conta, a.conta);
    assert.equal(statSync(join(a.estado, 'vaga-a.json')).mode & 0o777, 0o600);
    assert.deepEqual(eventos(a).map((e) => [e.tipo, e.dados]), [['vaga.registrada', { apelido: 'vaga-a' }]]);
    assert.equal((await registrarVaga(a, R)).erro, 'vaga_ja_registrada');
    assert.equal((await registrarVaga(a, R, { recursos: 'a b' }, 'vaga-b')).rc, 2);
  });
});

test('registrar-avisa-sem-conectores: diz "sem os conectores da conta", nunca "sem conectores"', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const r = await registrarVaga(a, R, { recursos: 'banco:piloto' });
    assert.equal(r.ok, true);
    assert.equal(r.avisos.length, 1);
    assert.match(r.avisos[0], /sem os conectores da conta/);
    assert.doesNotMatch(r.avisos[0], /sem conectores/);
    assert.match(r.avisos[0], /claude-in-chrome/);
    assert.equal(r.mcp, false);
    assert.deepEqual(r.recursos, ['banco:piloto']);
  });
});

test('registrar-mcp-fora-da-raiz-recusa: só arquivo regular dentro da raiz, e só o caminho é guardado', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const fora = join(a.base, 'mcp-fora.json');
    writeFileSync(fora, '{"mcpServers":{"segredo":{"command":"x"}}}');
    assert.equal((await registrarVaga(a, R, { mcp: fora })).erro, 'mcp_fora_da_raiz');
    const dentro = join(a.clone, 'mcp.json');
    writeFileSync(dentro, '{"mcpServers":{"segredo":{"command":"x"}}}');
    const ln = join(a.clone, 'mcp-link.json');
    symlinkSync(fora, ln);
    assert.equal((await registrarVaga(a, R, { mcp: ln })).erro, 'mcp_fora_da_raiz');
    assert.equal((await registrarVaga(a, R, { mcp: join(a.clone, 'nao-existe.json') })).erro, 'mcp_fora_da_raiz');
    assert.equal((await registrarVaga(a, R, { mcp: a.clone })).erro, 'mcp_fora_da_raiz', 'pasta não é arquivo de MCP');
    const ok = await registrarVaga(a, R, { mcp: dentro });
    assert.equal(ok.ok && ok.mcp, true);
    const texto = readFileSync(join(a.estado, 'vaga-a.json'), 'utf8');
    assert.equal(JSON.parse(texto).mcp, dentro);
    assert.doesNotMatch(texto, /segredo/, 'o conteúdo da config nunca é guardado');
  });
});

test('abrir-mcp-trocado-por-link-recusa: a config de MCP é conferida de novo na abertura', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const mcp = join(a.clone, 'mcp.json');
    writeFileSync(mcp, '{"mcpServers":{}}');
    assert.equal((await registrarVaga(a, R, { mcp })).ok, true);
    const fora = join(a.base, 'fora.json');
    writeFileSync(fora, '{}');
    unlinkSync(mcp);
    symlinkSync(fora, mcp);
    const r = await abrirVaga(a, R);
    assert.equal(r.erro, 'mcp_fora_da_raiz', JSON.stringify(r));
    assert.equal(bgCalls(a).length, 0);
    assert.equal(vigente(a), null);
  });
});

test('vaga-outra-conta-recusa: a vaga é da conta da regente', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    assert.equal((await registrarVaga(a, R)).ok, true);
    const outra = join(a.base, 'outra-conta');
    mkdirSync(outra);
    const r = await abrirVaga(a, R, { env: { CLAUDE_CONFIG_DIR: outra } });
    assert.equal(r.erro, 'vaga_outra_conta');
    assert.equal(bgCalls(a).length, 0);
    assert.equal(vigente(a), null);
  });
});

// ── abrir ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('abrir-argv-e-settings: argv exato, settings 0400 e o token só no arquivo', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const r = await abrirVaga(a, R);
    assert.equal(r.ok, true, JSON.stringify(r));
    const calls = bgCalls(a);
    assert.equal(calls.length, 1);
    const set = join(a.estado, 'vaga-a.settings.json');
    assert.deepEqual(calls[0].argv, ['--bg', '--name', 'GM-99 validação', '--strict-mcp-config', '--settings', set,
      'Rode o loop da entrega GM-99 com a skill gabarito-loop: consulte loop.mjs proxima e siga a ação. Plano: .harness/entregas/GM-99/plano.json.']);
    assert.equal(realpathSync(calls[0].cwd), a.clone, 'abre com cwd na raiz da vaga');
    assert.equal(statSync(set).mode & 0o777, 0o400);
    const cfg = JSON.parse(readFileSync(set, 'utf8'));
    assert.deepEqual(Object.keys(cfg.env).sort(), ['GABARITO_VAGA', 'GABARITO_VAGA_TOKEN']);
    assert.equal(cfg.env.GABARITO_VAGA, 'vaga-a');
    assert.match(cfg.env.GABARITO_VAGA_TOKEN, /^[0-9a-f]{48}$/);
    assert.deepEqual(cfg.worktree, { bgIsolation: 'none' });
    const token = cfg.env.GABARITO_VAGA_TOKEN;
    assert.equal(JSON.stringify(calls[0].argv).includes(token), false);
    assert.equal(JSON.stringify(r).includes(token), false);
    assert.equal(JSON.stringify(eventos(a)).includes(token), false);
    assert.equal(vigente(a).reserva.token, token);
    assert.equal(statSync(join(a.estado, readdirSync(a.estado).find((n) => /\.reserva\.1\.json$/.test(n)))).mode & 0o777, 0o600);
    assert.equal(statSync(join(a.estado, 'aberturas.jsonl')).mode & 0o777, 0o600);
    assert.deepEqual(eventos(a).filter((e) => e.tipo === 'vaga.aberta').map((e) => e.dados), [{ apelido: 'vaga-a', entrega: 'GM-99', nome: 'GM-99 validação', id: r.id, tentativa: 1 }]);
    assert.equal(r.id, JSON.parse(readFileSync(join(a.estado, readdirSync(a.estado).find((n) => /\.posse\./.test(n))), 'utf8')).id);
  });
});

test('abrir-sem-mcp-por-padrao: --strict-mcp-config sem --mcp-config', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    assert.equal((await abrirVaga(a, R)).ok, true);
    const { argv } = bgCalls(a)[0];
    assert.equal(argv.includes('--strict-mcp-config'), true);
    assert.equal(argv.includes('--mcp-config'), false);
  });
});

test('abrir-com-mcp-da-vaga: a ordem exata da M1, com a instrução sempre por último', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const mcp = join(a.clone, 'mcp.json');
    writeFileSync(mcp, '{"mcpServers":{}}');
    await registrarVaga(a, R, { mcp });
    const r = await abrirVaga(a, R);
    assert.equal(r.ok, true, JSON.stringify(r)); // o falso recusa (failed) a instrução logo depois de --mcp-config <arq>
    const { argv } = bgCalls(a)[0];
    const set = join(a.estado, 'vaga-a.settings.json');
    assert.deepEqual(argv.slice(0, 8), ['--bg', '--name', 'GM-99 validação', '--strict-mcp-config', '--mcp-config', realpathSync(mcp), '--settings', set]);
    assert.equal(argv.length, 9);
    assert.match(argv[8], /^Rode o loop da entrega GM-99/);
    assert.match(argv[argv.indexOf('--mcp-config') + 2], /^--/, 'a instrução nunca vem logo depois do arquivo de MCP');
  });
});

test('abrir-nome-em-uso: viva ou parada (só aparece com --all)', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    semear(a, [{ id: 'aaaa1111', sessionId: 'aaaa1111-x', name: 'GM-99 validação', cwd: '/qualquer', parada: true, startedAt: 1 }]);
    const r = await abrirVaga(a, R);
    assert.equal(r.erro, 'nome_em_uso', JSON.stringify(r));
    assert.match(r.mensagem, /outro assunto/);
    assert.equal(bgCalls(a).length, 0);
    assert.equal(vigente(a), null, 'a recusa não deixa reserva');
    // viva também recusa
    const d = dorminhoco(a);
    semear(a, [{ id: 'bbbb2222', sessionId: 'bbbb2222-x', name: 'GM-99 outra coisa', cwd: '/qualquer', pid: d.pid, startedAt: 1 }]);
    assert.equal((await abrirVaga(a, R, { assunto: 'outra coisa' })).erro, 'nome_em_uso');
    assert.equal((await abrirVaga(a, R, { assunto: 'livre' })).ok, true);
  });
});

test('abrir-vaga-ocupada-antes-do-nome: a sessão da própria vaga (reserva vigente sem o id dela) é vaga_ocupada com o nome, nunca nome_em_uso; 0 --bg e a reserva intacta', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const d = dorminhoco(a);
    // a sessão que o outro pedido abriu já está na lista; a reserva dele (sem o id) só aparece depois da 1ª leitura de `agents`
    semear(a, [{ id: 'cccc3333', sessionId: 'cccc3333-x', name: 'GM-99 validação', cwd: a.clone, pid: d.pid, startedAt: 1 }]);
    const outra = reservaAvulsa(a, R);
    const r = await abrirVaga(a, R, { cfg: { trocar: { quando: 'agents', apelido: 'vaga-a', reserva: outra.reserva } } });
    assert.equal(r.erro, 'vaga_ocupada', JSON.stringify(r));
    assert.match(r.mensagem, /GM-99 validação/);
    assert.equal(bgCalls(a).length, 0);
    assert.equal(vigente(a).reserva.token, outra.token, 'a reserva do outro pedido fica intacta');
    assert.deepEqual(vigente(a).reserva.ids, []);
  });
});

test('abrir-nome-de-fora-na-2a-tentativa: reserva anterior com a tentativa falha e sessão de fora com o nome ⇒ nome_em_uso, sem --bg e com a reserva anterior intacta', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const anterior = reservaAvulsa(a, R);
    anterior.reserva.prazo = Date.now() - 1000; // vencida: a 2ª tentativa seguiria
    // a reserva só existe depois da 1ª leitura de `agents`; a sessão de fora com o nome (id que a reserva não conhece) já está na lista
    semear(a, [{ id: 'dddd4444', sessionId: 'dddd4444-x', name: 'GM-99 validação', cwd: '/outro/lugar', parada: true, startedAt: 1 }]);
    const r = await abrirVaga(a, R, { cfg: { trocar: { quando: 'agents', apelido: 'vaga-a', reserva: anterior.reserva } } });
    assert.equal(r.erro, 'nome_em_uso', JSON.stringify(r));
    assert.equal(bgCalls(a).length, 0);
    assert.equal(vigente(a).reserva.token, anterior.token, 'a recusa deixa a reserva anterior como estava');
    assert.equal(vigente(a).reserva.tentativas, 1);
  });
});

test('abrir-nome-de-fora-reserva-liberada-no-meio: a reserva solta entre a leitura e a gravação, com sessão de fora de nome igual ⇒ nome_em_uso, sem --bg e sem reserva', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const outra = reservaAvulsa(a, R);
    writeFileSync(join(a.estado, 'aberturas.jsonl'), `${JSON.stringify({ em: Date.now() - 1000 })}\n`, { mode: 0o600 }); // com o registro, o teto lê o relógio (1ª leitura) e a reserva lê a 2ª
    semear(a, [{ id: 'eeee5555', sessionId: 'eeee5555-x', name: 'GM-99 validação', cwd: '/outro/lugar', parada: true, startedAt: 1 }]);
    const r = await abrirVaga(a, R, { cfg: { trocar: { quando: 'agents', apelido: 'vaga-a', reserva: outra.reserva }, trocarNoAgora: { apelido: 'vaga-a', reserva: { livre: true } } } });
    assert.equal(r.erro, 'nome_em_uso', JSON.stringify(r));
    assert.equal(bgCalls(a).length, 0);
    assert.equal(ocupadaAgora(a), false, 'nenhuma reserva fica para trás');
  });
});

test('abrir-nome-em-uso-antes-do-teto: vaga livre, nome de fora e teto de aberturas gasto ⇒ nome_em_uso (o conselho certo vem primeiro)', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    writeFileSync(join(a.estado, 'aberturas.jsonl'), `${Array.from({ length: 6 }, () => JSON.stringify({ em: Date.now() - 1000 })).join('\n')}\n`, { mode: 0o600 });
    semear(a, [{ id: 'ffff6666', sessionId: 'ffff6666-x', name: 'GM-99 validação', cwd: '/outro/lugar', parada: true, startedAt: 1 }]);
    assert.equal((await abrirVaga(a, R)).erro, 'nome_em_uso');
    assert.equal(bgCalls(a).length, 0);
  });
});

test('abrir-nome-41-recusa: 40 caracteres passam, 41 não, e controle não passa', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const assunto41 = 'x'.repeat(41 - 'GM-99 '.length);
    assert.equal((await abrirVaga(a, R, { assunto: assunto41 })).erro, 'nome_longo');
    assert.equal((await abrirVaga(a, R, { assunto: 'a\nb' })).rc, 2);
    assert.equal((await abrirVaga(a, R, { assunto: ' x' })).rc, 2);
    assert.equal((await abrirVaga(a, R, { assunto: '' })).rc, 2);
    assert.equal((await abrirVaga(a, R, { entrega: 'gm-99' })).rc, 2);
    assert.equal(bgCalls(a).length, 0);
    const ok = await abrirVaga(a, R, { assunto: 'x'.repeat(40 - 'GM-99 '.length) });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal([...ok.nome].length, 40);
  });
});

test('abrir-recusa-bypass: os 3 arquivos, e ilegível também recusa', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    mkdirSync(join(a.clone, '.claude'));
    const arquivos = [join(a.clone, '.claude/settings.json'), join(a.clone, '.claude/settings.local.json'), join(a.conta, 'settings.json')];
    for (const arq of arquivos) {
      writeFileSync(arq, JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }));
      const r = await abrirVaga(a, R);
      assert.equal(r.erro, 'abrir_bypass', `${arq}: ${JSON.stringify(r)}`);
      writeFileSync(arq, JSON.stringify({ permissions: { defaultMode: 'acceptEdits' } }));
    }
    assert.equal(bgCalls(a).length, 0);
    assert.equal(vigente(a), null);
    writeFileSync(arquivos[1], '{torto');
    assert.equal((await abrirVaga(a, R)).erro, 'config_ilegivel');
    writeFileSync(arquivos[1], JSON.stringify({ permissions: { defaultMode: 'default' } }));
    assert.equal((await abrirVaga(a, R)).ok, true);
  });
});

test('abrir-agents-ilegivel-recusa: nada é aberto nem reservado', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    for (const modo of ['rc1', 'lixo']) {
      writeFileSync(join(a.fake, 'agents'), modo);
      const r = await abrirVaga(a, R);
      assert.equal(r.erro, 'agents_ilegivel', `${modo}: ${JSON.stringify(r)}`);
    }
    assert.equal(bgCalls(a).length, 0);
    assert.equal(vigente(a), null);
  });
});

test('abrir-sem-processo-da-regente-recusa: sem ancestral claude e sem a sessão na lista; com ela, o processo vem de agents', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    psCfg(a, 'sem_nomes', '1');
    const semNomes = { PATH: a.env({}, { ps: true }).PATH };
    const r = await abrirVaga(a, R, { env: semNomes });
    assert.equal(r.erro, 'regente_sem_processo', JSON.stringify(r));
    assert.equal(bgCalls(a).length, 0);
    assert.equal(vigente(a), null);
    // sem CLAUDE_CODE_SESSION_ID: sessao_ausente
    const sem = a.env();
    delete sem.CLAUDE_CODE_SESSION_ID;
    const s = await R.exec(sem, { op: 'sessao', c: a.c, pos: ['abrir', 'vaga-a'], flags: { entrega: 'GM-99', assunto: 'x' } });
    assert.equal(s.erro, 'sessao_ausente');
    // a entrada da regente em `agents --json --all`, com pid, vale como processo
    const d = dorminhoco(a);
    await esperarAte(() => V.inicioDoProcesso(d.pid));
    semear(a, [{ id: 'cccc3333', sessionId: 'regente-1', name: 'regente', cwd: a.regRaiz, pid: d.pid, startedAt: 1 }]);
    const ok = await abrirVaga(a, R, { env: semNomes });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(vigente(a).reserva.regente.pid, d.pid);
  });
});

test('abrir-pasta-sem-confianca: desfaz a reserva e diz o passo', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('nao_confiada');
    const r = await abrirVaga(a, R);
    assert.equal(r.erro, 'pasta_sem_confianca');
    assert.match(r.mensagem, /abra a pasta uma vez e aceite/);
    assert.deepEqual(vigente(a).reserva, { livre: true });
    assert.equal(existsSync(join(a.estado, 'vaga-a.settings.json')), false);
    a.modo('normal');
    assert.equal((await abrirVaga(a, R)).ok, true, 'a vaga ficou livre');
  });
});

test('abrir-failed-conta-e-nao-prende: rc 0 com id e state failed; 1 tentativa; a 2ª abre; 2 falhas = teto e recuperar solta', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const cfg = { esperaPosse: 20000, passo: 100 };
    a.modo('failed');
    const r1 = await abrirVaga(a, R, { cfg });
    assert.equal(r1.erro, 'abertura_falhou', JSON.stringify(r1));
    assert.equal(vigente(a).reserva.tentativas, 1);
    assert.equal(vigente(a).reserva.ids.length, 1, 'o id da falha fica na reserva');
    // a 2ª abre logo, sem esperar o prazo
    a.modo('normal');
    const r2 = await abrirVaga(a, R, { cfg: { ...cfg, esperaPosse: 20000 } });
    assert.equal(r2.ok, true, JSON.stringify(r2));
    assert.equal(r2.tentativa, 2);
    assert.equal(eventos(a).filter((e) => e.tipo === 'vaga.aberta')[0].dados.tentativa, 2);
    assert.equal(vigente(a).reserva.tentativas, 2);
  });
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const cfg = { esperaPosse: 20000, passo: 100 };
    a.modo('failed');
    assert.equal((await abrirVaga(a, R, { cfg })).erro, 'abertura_falhou');
    assert.equal((await abrirVaga(a, R, { cfg })).erro, 'abertura_falhou');
    assert.equal(vigente(a).reserva.tentativas, 2);
    const r3 = await abrirVaga(a, R, { cfg });
    assert.equal(r3.erro, 'teto_de_tentativas');
    assert.equal(bgCalls(a).length, 2, 'a 3ª não chega a abrir');
    const rec = await cmdSessao(a, R, 'recuperar');
    assert.equal(rec.ok, true, JSON.stringify(rec));
    assert.deepEqual(vigente(a).reserva, { livre: true });
    assert.deepEqual(eventos(a).map((e) => e.tipo).filter((t) => t.startsWith('vaga.')), ['vaga.registrada', 'vaga.recuperada']);
  });
});

test('abrir-failed-nao-espera-o-prazo: com a falha já conhecida, a abertura sai antes do prazo (a menor de até 3 medidas) e consulta a lista 1 vez depois do --bg', async () => {
  // O tempo é a regra aqui (REQ-GAT-5): vale a menor de várias medidas, nunca uma só. Cada medida é um ambiente novo; a sobra é o prazo gravado
  // na reserva (agora + esperaPosse, do próprio produto) menos o relógio na volta do runner. Espera em laço ou espera única só voltam com o
  // prazo vencido (sobra <= 0) em TODAS as medidas; o produto íntegro volta em ~0,3 s dos 10 s e para na 1ª medida.
  const sobras = [];
  for (let medida = 1; medida <= 3; medida++) {
    let passou = false;
    await caso(async (a) => {
      const R = new Sessao(a, 'claude-r1');
      await registrarVaga(a, R);
      a.modo('failed');
      const r = await abrirVaga(a, R, { cfg: { esperaPosse: 10000, passo: 100 } });
      const sobra = vigente(a).reserva.prazo - Date.now();
      assert.equal(r.erro, 'abertura_falhou', JSON.stringify(r));
      sobras.push(sobra);
      if (sobra <= 0) return;
      passou = true;
      // reforço (não fecha a regra sozinho): 1 consulta à lista depois do --bg; esperar em laço (10000 ms / passo 100) seriam dezenas
      const chamadas = lerLinhas(join(a.fake, 'argv.jsonl')).map((x) => x.argv);
      const aposBg = chamadas.slice(chamadas.findIndex((x) => x.includes('--bg')) + 1).filter((x) => x[0] === 'agents');
      assert.equal(aposBg.length, 1, `consultas à lista depois do --bg: ${aposBg.length}`);
    });
    if (passou) break;
  }
  assert.ok(Math.max(...sobras) > 0, `a abertura esperou o prazo inteiro em todas as medidas (sobra do prazo, ms: ${sobras.join(', ')})`);
});

test('abrir-prazo-vira-incerta: sem entrada e sem posse até o prazo', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('fantasma');
    const r = await abrirVaga(a, R, { cfg: { esperaPosse: 700, passo: 100 } });
    assert.equal(r.erro, 'abertura_incerta', JSON.stringify(r));
    const v = vigente(a).reserva;
    assert.equal(v.tentativas, 1);
    assert.equal(V.ocupada(v), true);
    const lista = await R.exec(a.env(), { op: 'vaga', c: a.c, pos: ['listar'] });
    assert.deepEqual(lista.vagas.map((x) => [x.apelido, x.estado]), [['vaga-a', 'incerta']]);
    assert.equal(JSON.stringify(lista).includes(a.clone), false, 'listar não mostra o caminho do clone');
  });
});

test('incerta-confere-antes-de-repetir: posse tardia vira ja_aberta, sem 2ª abertura', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('fantasma');
    assert.equal((await abrirVaga(a, R, { cfg: { esperaPosse: 600, passo: 100 } })).erro, 'abertura_incerta');
    const token = vigente(a).reserva.token;
    const S = new Sessao(a, 'claude-s1');
    const t = await S.exec(a.env(comToken(token)), { op: 'tomar', sessao: 'tardia-aaaa-bbbb', origem: 'startup' });
    assert.equal(t.posse, 'minha');
    a.modo('normal');
    const r = await abrirVaga(a, R);
    assert.equal(r.erro, 'ja_aberta', JSON.stringify(r));
    assert.equal(bgCalls(a).length, 1);
  });
});

test('incerta-2-pedidos-1-abertura (2 processos reais)', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('fantasma');
    assert.equal((await abrirVaga(a, R, { cfg: { esperaPosse: 600, passo: 100 } })).erro, 'abertura_incerta');
    a.modo('normal');
    const rs = await Promise.all([abrirVaga(a, R), abrirVaga(a, R)]);
    const oks = rs.filter((r) => r.ok === true);
    const nao = rs.filter((r) => r.ok !== true);
    assert.equal(oks.length, 1, JSON.stringify(rs));
    assert.equal(oks[0].tentativa, 2);
    assert.equal(nao.length, 1);
    assert.equal(nao[0].erro, 'vaga_ocupada');
    assert.equal(bgCalls(a).length, 2, '1 da incerta e 1 da repetição');
  });
});

test('vaga-3-pedidos-1-sessao: 3 processos reais; 1 ok, 2 vaga_ocupada com o nome; 1 chamada --bg', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const rs = await Promise.all([abrirVaga(a, R), abrirVaga(a, R), abrirVaga(a, R)]);
    const oks = rs.filter((r) => r.ok === true);
    assert.equal(oks.length, 1, JSON.stringify(rs));
    const nao = rs.filter((r) => r.ok !== true);
    assert.equal(nao.length, 2);
    for (const r of nao) {
      assert.equal(r.erro, 'vaga_ocupada');
      assert.match(r.mensagem, /GM-99 validação/);
    }
    assert.equal(bgCalls(a).length, 1);
    assert.equal(eventos(a).filter((e) => e.tipo === 'vaga.aberta').length, 1);
  });
});

test('abrir-tetos: 6 aberturas por hora na máquina, 2 tentativas por vaga', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const recente = () => JSON.stringify({ em: Date.now() - 1000 });
    const velho = () => JSON.stringify({ em: Date.now() - 2 * 3600 * 1000 });
    // 6 velhas não contam
    writeFileSync(join(a.estado, 'aberturas.jsonl'), `${Array.from({ length: 6 }, velho).join('\n')}\n`, { mode: 0o600 });
    // 5 recentes: a 6ª passa
    writeFileSync(join(a.estado, 'aberturas.jsonl'), `${[...Array.from({ length: 5 }, recente), velho()].join('\n')}\n`, { mode: 0o600 });
    const seis = await abrirVaga(a, R, { assunto: 'sexta' });
    assert.equal(seis.ok, true, JSON.stringify(seis));
    await fecharVaga(a, R);
    // 6 recentes: a 7ª recusa na hora, sem abrir
    writeFileSync(join(a.estado, 'aberturas.jsonl'), `${Array.from({ length: 6 }, recente).join('\n')}\n`, { mode: 0o600 });
    const antes = bgCalls(a).length;
    const sete = await abrirVaga(a, R, { assunto: 'setima' });
    assert.equal(sete.erro, 'teto_de_aberturas');
    assert.equal(bgCalls(a).length, antes);
    // arquivo torto recusa, nunca vira 0
    writeFileSync(join(a.estado, 'aberturas.jsonl'), '{torto\n', { mode: 0o600 });
    assert.equal((await abrirVaga(a, R, { assunto: 'torta' })).erro, 'aberturas_ilegivel');
  });
});

test('abrir-para-copias-pelo-id: a dona fica; a cópia do mesmo nome e cwd é parada pelo id; outro cwd fica', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('duplicada');
    const r = await abrirVaga(a, R);
    assert.equal(r.ok, true, JSON.stringify(r));
    const todas = sessoesFalsas(a);
    assert.equal(todas.length, 3);
    const dona = todas.find((s) => s.id === r.id);
    const copia = todas.find((s) => s.id !== r.id && s.cwd === a.clone);
    const outra = todas.find((s) => s.cwd === '/outra-pasta');
    assert.equal(r.copias_paradas, 1);
    assert.deepEqual(stopCalls(a).map((s) => s.argv), [['stop', copia.id]], 'só a cópia do mesmo nome e cwd, pelo id');
    assert.notEqual(dona.parada, true);
    assert.notEqual(outra.parada, true);
    await esperarAte(() => V.processoMorto({ pid: copia.pid, inicio: 'qualquer' }) || !V.inicioDoProcesso(copia.pid));
    assert.notEqual(V.inicioDoProcesso(dona.pid), null, 'a dona segue viva');
    const ids = vigente(a).reserva.ids;
    assert.ok(ids.includes(dona.id) && ids.includes(copia.id));
    assert.equal(ids.includes(outra.id), false);
  });
});

// ── processo da sessão e posse ──────────────────────────────────────────────────────────────────────────────────────────────

test('processo-sem-variavel-usa-o-ancestral: comm claude e 2.1.352; ancestral de outro nome é pulado', async () => {
  await caso(async (a) => {
    for (const nome of ['claude-x', '2.1.352']) {
      const S = new Sessao(a, nome);
      const direto = await S.exec(a.env(), { op: 'processo' });
      assert.equal(direto.proc.pid, S.pid, nome);
      assert.equal(direto.proc.inicio, V.inicioDoProcesso(S.pid));
      const viaSh = await S.exec(a.env(), { op: 'processo' }, 'sh');
      assert.equal(viaSh.proc.pid, S.pid, `${nome}: o sh no meio é pulado`);
      assert.notEqual(viaSh.ppid, S.pid, 'o runner não é filho direto da sessão');
    }
  });
});

test('processo-com-variavel-de-outra-sessao: o ancestral mais próximo vale; a variável só como reserva e só se for ancestral', async () => {
  await caso(async (a) => {
    const A = new Sessao(a, 'claude-a');
    const B = new Sessao(a, 'claude-b');
    const link = join(a.bin2, 'claude-b2');
    symlinkSync(process.execPath, link);
    // CLAUDE_PID de processo vivo que não é ancestral: vale o mais próximo
    const x = await A.exec(a.env({ CLAUDE_PID: String(B.pid) }), { op: 'processo' });
    assert.equal(x.proc.pid, A.pid);
    // árvore claude(A) → sh → claude(B2) → runner, com CLAUDE_PID do avô: vale o B2, o mais próximo
    const y = await A.exec(a.env({ CLAUDE_PID: String(A.pid) }), { op: 'processo' }, link);
    assert.equal(y.proc.pid, y.ppid, 'o mais próximo é o pai do runner');
    assert.notEqual(y.proc.pid, A.pid);
    // sem nenhum ancestral com nome de claude: a variável só vale se for um ancestral
    psCfg(a, 'sem_nomes', '1');
    const sem = a.env({}, { ps: true });
    const z1 = await A.exec({ ...sem, CLAUDE_PID: String(A.pid) }, { op: 'processo' });
    assert.equal(z1.proc.pid, A.pid, 'a variável aponta um ancestral');
    const z2 = await A.exec({ ...sem, CLAUDE_PID: String(B.pid) }, { op: 'processo' });
    assert.equal(z2.proc, null, 'a variável herdada de um processo que não é ancestral não vale');
    const z3 = await A.exec({ ...sem }, { op: 'processo' });
    assert.equal(z3.proc, null);
    const z4 = await A.exec({ ...sem, CLAUDE_PID: 'abc' }, { op: 'processo' });
    assert.equal(z4.proc, null);
  });
});

async function dona(a, { apelido = 'vaga-a', nomeS = 'claude-s1', sessao = 'dona1111-aaaa', listada = true } = {}) {
  registroDireto(a, apelido);
  const R = new Sessao(a, 'claude-r1');
  const { token, reserva } = reservar(a, { apelido, regente: regenteDe(a, R) });
  const A = new Sessao(a, nomeS);
  const env = a.env(comToken(token, apelido));
  const antes = await A.exec(env, { op: 'situacao' });
  const t = await A.exec(env, { op: 'tomar', sessao, origem: 'startup' });
  // a sessão da dona aparece em `claude agents` como viva, com o id e o pid dela (o `stop` do falso a mata pelo pid)
  if (listada) semear(a, [{ id: sessao.slice(0, 8), sessionId: sessao, name: 'GM-99 validação', cwd: a.clone, pid: A.pid, startedAt: 1 }]);
  return { R, A, token, reserva, env, antes, t, apelido, sessao };
}
const posseDe = (a, token, apelido = 'vaga-a') => V.lerPosseDoToken(a.estado, apelido, token);

test('posse-matriz: cada linha da tabela de casos, com processos reais no lugar do claude', async () => {
  await caso(async (a) => {
    const { A, token, env, antes, t, sessao } = await dona(a);
    // início, sem posse: antes do hook `sem_posse`; o startup cria a posse; quem perde é cópia
    assert.deepEqual([antes.situacao, antes.pode], ['sem_posse', false]);
    assert.equal(t.posse, 'minha');
    assert.deepEqual((await A.exec(env, { op: 'situacao' })).situacao, 'dona');
    const p0 = posseDe(a, token);
    assert.deepEqual([p0.pid, p0.sessao, p0.id], [A.pid, sessao, 'dona1111']);
    assert.equal(statSync(join(a.estado, readdirSync(a.estado).find((n) => /\.posse\./.test(n)))).mode & 0o777, 0o600);
    // /clear: a conversa muda, o processo fica; `dona` mesmo sem o hook; o hook renova a sessão e o id fica
    assert.equal((await A.exec(env, { op: 'situacao' })).pode, true);
    assert.equal((await A.exec(env, { op: 'tomar', sessao: 'clear222-bbbb', origem: 'clear' })).posse, 'minha');
    assert.deepEqual([posseDe(a, token).sessao, posseDe(a, token).id, posseDe(a, token).pid], ['clear222-bbbb', 'dona1111', A.pid]);
    // compactação: nada muda
    const antesC = readFileSync(join(a.estado, readdirSync(a.estado).find((n) => /\.posse\./.test(n))), 'utf8');
    assert.equal((await A.exec(env, { op: 'tomar', sessao: 'clear222-bbbb', origem: 'compact' })).posse, 'minha');
    assert.equal(readFileSync(join(a.estado, readdirSync(a.estado).find((n) => /\.posse\./.test(n))), 'utf8'), antesC);
    // 2ª sessão em outro processo com o token, startup: a posse já existe, ela é cópia e não grava
    const C = new Sessao(a, 'claude-c1');
    const rc = await C.exec(env, { op: 'tomar', sessao: 'copia333-cccc', origem: 'startup' });
    assert.deepEqual(rc, { posse: 'recusada', motivo: 'copia' });
    assert.equal((await C.exec(env, { op: 'situacao' })).situacao, 'copia');
    assert.equal((await C.exec(env, { op: 'situacao', sessao: 'copia333-cccc' })).pode, false);
    assert.equal(posseDe(a, token).pid, A.pid, 'a posse não mudou');
    // `--resume` com a dona viva: mesma conversa, outro processo
    const D = new Sessao(a, 'claude-d1');
    assert.equal((await D.exec(env, { op: 'situacao', sessao: 'clear222-bbbb' })).situacao, 'copia', 'a dona vive: não é retomada');
    assert.deepEqual(await D.exec(env, { op: 'tomar', sessao: 'clear222-bbbb', origem: 'resume' }), { posse: 'recusada', motivo: 'copia' });
    assert.equal((await A.exec(env, { op: 'situacao' })).situacao, 'dona', 'a dona segue dona');
    // `--bg --resume` com a dona viva (fork): outra conversa, outro processo
    assert.equal((await D.exec(env, { op: 'situacao', sessao: 'fork4444-dddd' })).situacao, 'copia');
    assert.equal((await D.exec(env, { op: 'tomar', sessao: 'fork4444-dddd', origem: 'startup' })).posse, 'recusada');
    // stop + attach: a dona morre; o processo novo chega com a mesma conversa
    await A.encerrar();
    const E = new Sessao(a, 'claude-e1');
    assert.equal((await E.exec(env, { op: 'situacao' })).situacao, 'copia', 'antes do hook a retomada ainda não é dona');
    assert.equal((await E.exec(env, { op: 'situacao', sessao: 'clear222-bbbb' })).situacao, 'retomada');
    assert.equal((await E.exec(env, { op: 'tomar', sessao: 'clear222-bbbb', origem: 'resume' })).posse, 'minha');
    assert.equal((await E.exec(env, { op: 'situacao' })).situacao, 'dona', 'depois do hook');
    assert.deepEqual([posseDe(a, token).pid, posseDe(a, token).id], [E.pid, 'dona1111']);
    // outra conversa com a dona (E) viva e outro processo: não é retomada
    const F = new Sessao(a, 'claude-f1');
    assert.equal((await F.exec(env, { op: 'tomar', sessao: 'clear222-bbbb', origem: 'resume' })).posse, 'recusada');
    // a dona morta e outra conversa: não retoma
    await E.encerrar();
    assert.equal((await F.exec(env, { op: 'situacao', sessao: 'estranha5-eeee' })).situacao, 'copia');
    assert.equal((await F.exec(env, { op: 'tomar', sessao: 'estranha5-eeee', origem: 'resume' })).posse, 'recusada');
  });
});

test('posse-matriz: token que não é o vigente, posse ilegível, link, sem token e token torto', async () => {
  await caso(async (a) => {
    const { A, token, env } = await dona(a);
    assert.equal((await A.exec(env, { op: 'situacao' })).situacao, 'dona');
    // sem token: sem vaga, trabalha
    const sem = a.env();
    assert.deepEqual(await A.exec(sem, { op: 'situacao' }), { situacao: 'sem_vaga', pode: true });
    // token torto ou sem o apelido: ilegível
    assert.equal((await A.exec(a.env({ GABARITO_VAGA_TOKEN: 'curto', GABARITO_VAGA: 'vaga-a' }), { op: 'situacao' })).situacao, 'ilegivel');
    assert.equal((await A.exec(a.env({ GABARITO_VAGA_TOKEN: token }), { op: 'situacao' })).situacao, 'ilegivel');
    assert.equal((await A.exec(a.env({ GABARITO_VAGA_TOKEN: token, GABARITO_VAGA: '../x' }), { op: 'situacao' })).situacao, 'ilegivel');
    // token de uma geração que não é a vigente
    assert.equal((await A.exec(a.env(comToken(novoToken())), { op: 'situacao' })).situacao, 'ilegivel');
    // posse que vira link
    const arq = join(a.estado, readdirSync(a.estado).find((n) => /\.posse\./.test(n)));
    const bytes = readFileSync(arq);
    const alvo = join(a.base, 'alvo-posse');
    writeFileSync(alvo, bytes, { mode: 0o600 });
    unlinkSync(arq);
    symlinkSync(alvo, arq);
    assert.equal((await A.exec(env, { op: 'situacao' })).situacao, 'ilegivel');
    unlinkSync(arq);
    writeFileSync(arq, '{torto', { mode: 0o600 });
    assert.equal((await A.exec(env, { op: 'situacao' })).situacao, 'ilegivel');
    unlinkSync(arq);
    writeFileSync(arq, bytes, { mode: 0o666 });
    chmodSync(arq, 0o666);
    assert.equal((await A.exec(env, { op: 'situacao' })).situacao, 'ilegivel', 'modo aberto não vale');
    chmodSync(arq, 0o600);
    assert.equal((await A.exec(env, { op: 'situacao' })).situacao, 'dona');
    // a vaga é solta: o token deixa de valer
    V.mudarReserva('vaga-a', a.estadoEnv, () => ({ livre: true }));
    assert.equal((await A.exec(env, { op: 'situacao' })).situacao, 'ilegivel');
    assert.equal((await A.exec(env, { op: 'tomar', sessao: 'zzz-aaaa', origem: 'startup' })).posse, 'recusada');
  });
});

test('copia-por-fork-recusada: a cópia por fork (sessão nova, outro processo) não grava e a dona segue', async () => {
  await caso(async (a) => {
    const { A, token, env } = await dona(a);
    const F = new Sessao(a, 'claude-fk');
    const antes = readFileSync(join(a.estado, readdirSync(a.estado).find((n) => /\.posse\./.test(n))), 'utf8');
    assert.equal((await F.exec(env, { op: 'situacao', sessao: 'fork9999-zzzz' })).situacao, 'copia');
    assert.equal((await F.exec(env, { op: 'tomar', sessao: 'fork9999-zzzz', origem: 'startup' })).posse, 'recusada');
    const negada = await F.exec(env, { op: 'exigir' });
    assert.equal(negada.erro, 'sessao_sem_posse');
    for (const segredo of [token, a.estado, a.clone, a.conta]) assert.equal(negada.mensagem.includes(segredo), false, 'a recusa não cita token nem caminho');
    assert.equal((await A.exec(env, { op: 'exigir' })).ok, true);
    assert.equal(readFileSync(join(a.estado, readdirSync(a.estado).find((n) => /\.posse\./.test(n))), 'utf8'), antes);
    assert.equal(posseDe(a, token).pid, A.pid);
  });
});

test('sem-token-nao-toca-o-disco: sem token a resposta é sem_vaga sem ler pasta, sem ps e sem criar nada', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const inexistente = join(a.base, 'nunca', 'criada');
    const log = join(a.base, 'ps.log');
    psCfg(a, 'log', log);
    const env = a.env({ GABARITO_ESTADO_DIR: inexistente }, { ps: true });
    assert.deepEqual(await R.exec(env, { op: 'situacao' }), { situacao: 'sem_vaga', pode: true });
    assert.equal(existsSync(join(a.base, 'nunca')), false);
    assert.equal(existsSync(log), false, 'o ps não rodou');
    assert.equal((await R.exec(env, { op: 'exigir' })).ok, true);
    assert.equal(existsSync(log), false, 'nem para exigir a posse');
    assert.equal(existsSync(join(a.base, 'nunca')), false);
    // controle positivo: com o ps falso na frente, uma leitura de processo deixa rastro no log (a prova acima não é cega)
    assert.equal((await R.exec(env, { op: 'processo' })).proc.pid, R.pid);
    assert.equal(existsSync(log), true);
  });
});

test('gate-nao-herda-a-vaga: semVaga tira as duas variáveis e nada mais', () => {
  const env = { GABARITO_VAGA: 'x', GABARITO_VAGA_TOKEN: 't', GABARITO_ESTADO_DIR: '/e', PATH: '/p' };
  assert.deepEqual(V.semVaga(env), { GABARITO_ESTADO_DIR: '/e', PATH: '/p' });
  assert.equal(Object.hasOwn(env, 'GABARITO_VAGA_TOKEN'), true, 'não muda o original');
});

// ── recuperar e fechar ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('recuperar-exige-as-duas-provas: id fora de agents --all E pid morto', async () => {
  await caso(async (a) => {
    const { R, A, token } = await dona(a, { listada: false });
    const posse = posseDe(a, token);
    // id ainda listado (parada) e pid morto: recusa
    await A.encerrar();
    semear(a, [{ id: posse.id, sessionId: posse.sessao, name: 'GM-99 validação', cwd: a.clone, parada: true, startedAt: 1 }]);
    assert.equal((await cmdSessao(a, R, 'recuperar')).erro, 'sessao_listada');
    // id fora da lista e pid vivo: recusa
    const D = new Sessao(a, 'claude-s2');
    writeFileSync(join(a.fake, 'sessoes.json'), '[]');
    V.substituir(V.arqPosse(a.estado, 'vaga-a', token), { ...posse, pid: D.pid, inicio: V.inicioDoProcesso(D.pid) });
    assert.equal((await cmdSessao(a, R, 'recuperar')).erro, 'processo_vivo');
    assert.equal(V.ocupada(vigente(a).reserva), true);
    // as duas provas: solta, apaga a posse e grava o evento
    await D.encerrar();
    const ok = await cmdSessao(a, R, 'recuperar');
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.deepEqual(vigente(a).reserva, { livre: true });
    assert.equal(existsSync(V.arqPosse(a.estado, 'vaga-a', token)), false);
    assert.deepEqual(eventos(a).map((e) => [e.tipo, e.dados]).filter(([t]) => t.startsWith('vaga.')), [['vaga.recuperada', { apelido: 'vaga-a' }]]);
    assert.equal((await cmdSessao(a, R, 'recuperar')).erro, 'vaga_livre');
  });
});

test('recuperar-incerta-sem-posse: nenhuma sessão viva com o id ou o nome, e prazo vencido ou todas failed', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    registroDireto(a);
    reservar(a, { regente: regenteDe(a, R), prazoEm: 60000 });
    // no prazo e sem tentativa falhada: recusa
    assert.equal((await cmdSessao(a, R, 'recuperar')).erro, 'prazo_nao_vencido');
    // prazo vencido, sem entrada: solta
    const v = vigente(a);
    V.mudarReserva('vaga-a', a.estadoEnv, (x) => ({ ...x, prazo: Date.now() - 1000 }));
    assert.equal(v.n < vigente(a).n, true);
    // sessão viva com o nome: recusa mesmo vencido
    const d = dorminhoco(a);
    semear(a, [{ id: 'dddd4444', sessionId: 'dddd4444-x', name: 'GM-99 validação', cwd: a.clone, pid: d.pid, startedAt: 1 }]);
    assert.equal((await cmdSessao(a, R, 'recuperar')).erro, 'sessao_viva');
    writeFileSync(join(a.fake, 'sessoes.json'), '[]');
    const ok = await cmdSessao(a, R, 'recuperar');
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.deepEqual(vigente(a).reserva, { livre: true });
  });
});

test('fechar-incerta: sem posse, o id guardado na reserva; sem ids, a única sessão do nome e do cwd; nenhuma recusa e indica recuperar', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('sem_hook');
    const r = await abrirVaga(a, R, { cfg: { esperaPosse: 800, passo: 100 } });
    assert.equal(r.erro, 'abertura_incerta', JSON.stringify(r));
    const [s] = sessoesFalsas(a);
    assert.deepEqual(vigente(a).reserva.ids, [s.id]);
    const f = await fecharVaga(a, R);
    assert.equal(f.ok, true, JSON.stringify(f));
    assert.deepEqual(stopCalls(a).map((x) => x.argv), [['stop', s.id]]);
    assert.deepEqual(vigente(a).reserva, { livre: true });
    assert.equal(V.inicioDoProcesso(s.pid), null, 'o processo morreu antes de a vaga ficar livre');
    assert.deepEqual(eventos(a).filter((e) => e.tipo === 'vaga.fechada').map((e) => e.dados), [{ apelido: 'vaga-a', id: s.id }]);
  });
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    registroDireto(a);
    reservar(a, { regente: regenteDe(a, R), ids: [] });
    // sem ids nem sessão: recusa e indica recuperar
    const nenhuma = await fecharVaga(a, R);
    assert.equal(nenhuma.erro, 'sem_sessao');
    assert.match(nenhuma.mensagem, /recuperar/);
    // sem ids: a única sessão com o nome e o cwd
    const d = dorminhoco(a);
    semear(a, [{ id: 'eeee5555', sessionId: 'eeee5555-x', name: 'GM-99 validação', cwd: a.clone, pid: d.pid, startedAt: 1 }, { id: 'ffff6666', sessionId: 'ffff6666-x', name: 'GM-99 validação', cwd: '/outro', pid: d.pid, startedAt: 1 }]);
    const ok = await fecharVaga(a, R);
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.deepEqual(stopCalls(a).map((x) => x.argv), [['stop', 'eeee5555']]);
  });
  await caso(async (a) => {
    // duas sessões com o nome e o cwd e nenhum id: ambíguo, não para nenhuma
    const R = new Sessao(a, 'claude-r1');
    registroDireto(a);
    reservar(a, { regente: regenteDe(a, R), ids: [] });
    const d = dorminhoco(a);
    semear(a, ['1111aaaa', '2222bbbb'].map((id) => ({ id, sessionId: `${id}-x`, name: 'GM-99 validação', cwd: a.clone, pid: d.pid, startedAt: 1 })));
    assert.equal((await fecharVaga(a, R)).erro, 'sessao_ambigua');
    assert.equal(stopCalls(a).length, 0);
  });
});

test('fechar-so-da-regente: outra sessão não fecha; a mensagem indica assumir', async () => {
  await caso(async (a) => {
    const { R, token } = await dona(a);
    const X = new Sessao(a, 'claude-x1');
    const antes = readdirSync(a.estado).sort();
    const r = await fecharVaga(a, X, { env: { CLAUDE_CODE_SESSION_ID: 'outra-regente' } });
    assert.equal(r.erro, 'so_a_regente', JSON.stringify(r));
    assert.match(r.mensagem, /assumir/);
    assert.equal(stopCalls(a).length, 0);
    assert.deepEqual(readdirSync(a.estado).sort(), antes, 'nada mudou');
    assert.equal(vigente(a).reserva.token, token);
    // a mesma conversa da regente, mas em outro processo com a regente viva: também recusa
    const Y = new Sessao(a, 'claude-y1');
    assert.equal((await fecharVaga(a, Y)).erro, 'so_a_regente');
    // a própria regente fecha
    const ok = await fecharVaga(a, R, { cfg: { prazoMorte: 3000 } });
    assert.equal(ok.ok, true, JSON.stringify(ok));
  });
});

test('fechar-pela-regente-depois-do-clear: o mesmo processo com a conversa nova ainda fecha', async () => {
  await caso(async (a) => {
    const { R } = await dona(a);
    const ok = await fecharVaga(a, R, { env: { CLAUDE_CODE_SESSION_ID: 'regente-2' }, cfg: { prazoMorte: 3000 } });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.deepEqual(vigente(a).reserva, { livre: true });
  });
});

test('regente-clear-e-reinicio: clear no mesmo processo, depois resume em outro: fecha', async () => {
  await caso(async (a) => {
    const { R } = await dona(a);
    // /clear: o hook renova a conversa
    assert.equal((await R.exec(a.env({ CLAUDE_CODE_SESSION_ID: 'regente-2' }), { op: 'renovar', sessao: 'regente-2' })).mudadas, 1);
    assert.equal(vigente(a).reserva.regente.sessao, 'regente-2');
    assert.equal(vigente(a).reserva.regente.pid, R.pid);
    // o terminal fecha e a conversa volta em outro processo (--continue)
    await R.encerrar();
    const R2 = new Sessao(a, 'claude-r2');
    assert.equal((await fecharVaga(a, R2, { env: { CLAUDE_CODE_SESSION_ID: 'regente-3' } })).erro, 'so_a_regente', 'outra conversa não é a regente');
    assert.equal((await R2.exec(a.env({ CLAUDE_CODE_SESSION_ID: 'regente-2' }), { op: 'renovar', sessao: 'regente-2' })).mudadas, 1);
    assert.equal(vigente(a).reserva.regente.pid, R2.pid);
    const ok = await fecharVaga(a, R2, { env: { CLAUDE_CODE_SESSION_ID: 'regente-2' }, cfg: { prazoMorte: 3000 } });
    assert.equal(ok.ok, true, JSON.stringify(ok));
  });
  await caso(async (a) => {
    // sem o hook de renovação: a retomada (mesma conversa, processo antigo morto) também fecha
    const { R } = await dona(a);
    assert.equal((await R.exec(a.env({ CLAUDE_CODE_SESSION_ID: 'regente-2' }), { op: 'renovar', sessao: 'regente-2' })).mudadas, 1);
    await R.encerrar();
    const R2 = new Sessao(a, 'claude-r2');
    const ok = await fecharVaga(a, R2, { env: { CLAUDE_CODE_SESSION_ID: 'regente-2' }, cfg: { prazoMorte: 3000 } });
    assert.equal(ok.ok, true, JSON.stringify(ok));
  });
});

test('fechar-sessao-parada: a sessão parada e listada se fecha sem stop', async () => {
  await caso(async (a) => {
    const { R, A, token } = await dona(a, { listada: false });
    const posse = posseDe(a, token);
    await A.encerrar();
    semear(a, [{ id: posse.id, sessionId: posse.sessao, name: 'GM-99 validação', cwd: a.clone, parada: true, startedAt: 1 }]);
    const ok = await fecharVaga(a, R);
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(stopCalls(a).length, 0);
    assert.deepEqual(vigente(a).reserva, { livre: true });
    assert.equal(existsSync(V.arqPosse(a.estado, 'vaga-a', token)), false);
    assert.equal(existsSync(V.arqSettings(a.estado, 'vaga-a')), false);
    assert.deepEqual(eventos(a).filter((e) => e.tipo === 'vaga.fechada').map((e) => e.dados), [{ apelido: 'vaga-a', id: posse.id }]);
  });
});

test('fechar-espera-a-morte: o falso morre 700 ms depois do stop; a vaga só fica livre com o processo morto; o que nunca morre recusa', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const r = await abrirVaga(a, R);
    assert.equal(r.ok, true, JSON.stringify(r));
    const sess = sessoesFalsas(a).find((s) => s.id === r.id);
    assert.notEqual(V.inicioDoProcesso(sess.pid), null);
    const f = await fecharVaga(a, R);
    assert.equal(f.ok, true, JSON.stringify(f));
    assert.equal(V.inicioDoProcesso(sess.pid), null, 'quando a vaga ficou livre o processo já tinha morrido');
    assert.deepEqual(vigente(a).reserva, { livre: true });
    assert.deepEqual(stopCalls(a).map((x) => x.argv), [['stop', r.id]]);
  });
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const r = await abrirVaga(a, R);
    assert.equal(r.ok, true);
    writeFileSync(join(a.fake, 'stop'), 'nunca');
    const antes = readdirSync(a.estado).sort().map((n) => [n, readFileSync(join(a.estado, n), 'utf8')]);
    const f = await fecharVaga(a, R, { cfg: { prazoMorte: 600 } });
    assert.equal(f.erro, 'sessao_ainda_viva', JSON.stringify(f));
    const depois = readdirSync(a.estado).sort().map((n) => [n, readFileSync(join(a.estado, n), 'utf8')]);
    assert.deepEqual(depois, antes, 'a reserva e os arquivos têm os mesmos bytes');
    assert.equal(eventos(a).filter((e) => e.tipo === 'vaga.fechada').length, 0);
    // repetir é seguro: quando o processo morre, o comando fecha
    const sess = sessoesFalsas(a).find((s) => s.id === r.id);
    process.kill(sess.pid, 'SIGKILL');
    await esperarAte(() => V.inicioDoProcesso(sess.pid) === null);
    const de_novo = await fecharVaga(a, R);
    assert.equal(de_novo.ok, true, JSON.stringify(de_novo));
  });
});

test('fechar-espera-a-morte: ps ilegível sobre o pid da dona recusa e a vaga segue ocupada', async () => {
  await caso(async (a) => {
    const { R, A } = await dona(a);
    psCfg(a, 'falha', A.pid);
    const r = await fecharVaga(a, R, { env: a.env({}, { ps: true }), cfg: { prazoMorte: 500 } });
    assert.equal(r.erro, 'sessao_ainda_viva', JSON.stringify(r));
    assert.equal(V.ocupada(vigente(a).reserva), true);
  });
});

test('fechar-recusa-task-em-voo: viva e parada, com a mensagem; diário ilegível também recusa', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const r = await abrirVaga(a, R);
    assert.equal(r.ok, true, JSON.stringify(r));
    // diário da vaga: plano com a T1 e a T1 iniciada
    const dirE = join(a.clone, '.harness/entregas/GM-99');
    writeFileSync(join(dirE, 'plano.json'), JSON.stringify({ entrega: 'GM-99', tasks: [{ id: 'T1' }] }));
    const { append } = await import(urlDe(join(GATES, 'dist/diario.js')));
    const w = append(dirE, 'vaga-s', { ts: new Date().toISOString(), autor: 't', sessao: 'vaga-s', agente: 'orquestrador', tipo: 'task.iniciada', dados: { task: 'T1', papel: 'implementador' } });
    assert.equal(w.ok, true, JSON.stringify(w));
    const f = await fecharVaga(a, R);
    assert.equal(f.erro, 'task_em_voo', JSON.stringify(f));
    assert.match(f.mensagem, /T1/);
    assert.doesNotMatch(f.mensagem, /claude attach/, 'viva: não pede attach');
    assert.equal(stopCalls(a).length, 0);
    assert.equal(V.ocupada(vigente(a).reserva), true);
    // parada: a mensagem traz o attach
    const sess = sessoesFalsas(a).find((s) => s.id === r.id);
    writeFileSync(join(a.fake, 'sessoes.json'), JSON.stringify(sessoesFalsas(a).map((s) => (s.id === r.id ? { ...s, parada: true } : s))));
    process.kill(sess.pid, 'SIGKILL');
    await esperarAte(() => V.inicioDoProcesso(sess.pid) === null);
    const g = await fecharVaga(a, R);
    assert.equal(g.erro, 'task_em_voo');
    assert.match(g.mensagem, new RegExp(`claude attach ${r.id}`));
    // diário ilegível: não fecha
    appendFileSync(join(dirE, readdirSync(dirE).find((n) => /^events\./.test(n))), '{torto\n');
    assert.equal((await fecharVaga(a, R)).erro, 'diario_ilegivel');
    assert.equal(V.ocupada(vigente(a).reserva), true);
  });
});

test('fechar-id-fora-da-forma-nao-vai-ao-stop: a/b, --x e 65 caracteres', async () => {
  for (const id of ['a/b', '--x', 'a'.repeat(65)]) {
    await caso(async (a) => {
      const R = new Sessao(a, 'claude-r1');
      registroDireto(a);
      reservar(a, { regente: regenteDe(a, R), ids: [] });
      const d = dorminhoco(a);
      semear(a, [{ id, sessionId: 'zzzz-x', name: 'GM-99 validação', cwd: a.clone, pid: d.pid, startedAt: 1 }]);
      const r = await fecharVaga(a, R);
      assert.equal(r.erro, 'id_invalido', `${id}: ${JSON.stringify(r)}`);
      assert.equal(stopCalls(a).length, 0);
      assert.equal(V.ocupada(vigente(a).reserva), true);
    });
  }
});

// ── assumir ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Vaga aberta pela regente R1 (sessão regente-1), dona viva A, pronta para os testes de `assumir`. */
async function vagaAssumivel(a) {
  const x = await dona(a);
  return x;
}
const envQ = (a, extra = {}) => ({ CLAUDE_CODE_SESSION_ID: 'q-1', ...extra });

test('regente-morta-assume: assume, fecha e grava o evento; 2 ao mesmo tempo, 1', async () => {
  await caso(async (a) => {
    const { R, A, token } = await vagaAssumivel(a);
    await R.encerrar();
    const Q = new Sessao(a, 'claude-q1');
    const Q2 = new Sessao(a, 'claude-q2');
    const rs = await Promise.all([cmdSessao(a, Q, 'assumir', { env: envQ(a) }), cmdSessao(a, Q2, 'assumir', { env: envQ(a, { CLAUDE_CODE_SESSION_ID: 'q-2' }) })]);
    const oks = rs.filter((r) => r.ok === true);
    assert.equal(oks.length, 1, JSON.stringify(rs));
    const perdeu = rs.find((r) => r.ok !== true);
    assert.equal(perdeu.erro, 'regente_viva', JSON.stringify(perdeu));
    const ganhou = rs[0].ok === true ? Q : Q2;
    const sessaoGanha = rs[0].ok === true ? 'q-1' : 'q-2';
    const rg = vigente(a).reserva.regente;
    assert.deepEqual([rg.sessao, rg.pid, rg.entrega], [sessaoGanha, ganhou.pid, 'GM-99']);
    assert.equal(vigente(a).reserva.token, token, 'a vaga e a dona seguem as mesmas');
    assert.equal(eventos(a).filter((e) => e.tipo === 'vaga.assumida').length, 1);
    assert.deepEqual(eventos(a).find((e) => e.tipo === 'vaga.assumida').dados, { apelido: 'vaga-a' });
    // quem assumiu fecha
    const f = await fecharVaga(a, ganhou, { env: envQ(a, { CLAUDE_CODE_SESSION_ID: sessaoGanha }), cfg: { prazoMorte: 3000 } });
    assert.equal(f.ok, true, JSON.stringify(f));
    assert.equal(eventos(a).filter((e) => e.tipo === 'vaga.fechada').length, 1);
    void A;
  });
});

test('regente-viva-nao-cede: processo vivo, ps ilegível e sessão viva em outro processo', async () => {
  await caso(async (a) => {
    const { R } = await vagaAssumivel(a);
    const Q = new Sessao(a, 'claude-q1');
    // 1) a regente vive
    assert.equal((await cmdSessao(a, Q, 'assumir', { env: envQ(a) })).erro, 'regente_viva');
    // a prova de morte vem antes da origem: de outra entrega e com a regente viva, a recusa é a da regente viva
    const daOutra = await cmdSessao(a, Q, 'assumir', { env: envQ(a), c: { ...a.c, entrega: 'GM-98', dirEntrega: join(a.regRaiz, '.harness/entregas/GM-98') } });
    assert.equal(daOutra.erro, 'regente_viva', JSON.stringify(daOutra));
    // 2) a regente morre mas o ps não consegue ler o pid dela: conta como viva
    const pidR = R.pid;
    await R.encerrar();
    psCfg(a, 'falha', pidR);
    const sem = await cmdSessao(a, Q, 'assumir', { env: { ...a.env(envQ(a), { ps: true }) } });
    assert.equal(sem.erro, 'regente_viva', JSON.stringify(sem));
    // 3) a regente morreu, mas a conversa dela aparece viva em outro processo (a lista tem a sessão com pid)
    const d = dorminhoco(a);
    semear(a, [{ id: 'regr1111', sessionId: 'regente-1', name: 'regente', cwd: a.regRaiz, pid: d.pid, startedAt: 1 }]);
    assert.equal((await cmdSessao(a, Q, 'assumir', { env: envQ(a) })).erro, 'regente_viva');
    assert.equal(vigente(a).reserva.regente.sessao, 'regente-1', 'nada mudou');
    assert.equal(eventos(a).filter((e) => e.tipo === 'vaga.assumida').length, 0);
    // 4) sem a sessão viva e com a regente morta: assume
    writeFileSync(join(a.fake, 'sessoes.json'), '[]');
    assert.equal((await cmdSessao(a, Q, 'assumir', { env: envQ(a) })).ok, true);
  });
});

test('sessao-estranha-nao-assume: outra entrega, outro repositório, outra conta e sessão com token', async () => {
  await caso(async (a) => {
    const { R, A, env } = await vagaAssumivel(a);
    await R.encerrar();
    const Q = new Sessao(a, 'claude-q1');
    const antes = JSON.stringify(vigente(a));
    const outraEntrega = await cmdSessao(a, Q, 'assumir', { env: envQ(a), c: { ...a.c, entrega: 'GM-98', dirEntrega: join(a.regRaiz, '.harness/entregas/GM-98') } });
    assert.equal(outraEntrega.erro, 'outra_origem', JSON.stringify(outraEntrega));
    assert.match(outraEntrega.mensagem, /GM-99/);
    const outroRepo = join(a.base, 'outro-repo');
    mkdirSync(join(outroRepo, '.harness/entregas/GM-99'), { recursive: true });
    git(outroRepo, 'init', '-q', '-b', 'main');
    const r2 = await cmdSessao(a, Q, 'assumir', { env: envQ(a), c: { ...a.c, cwd: outroRepo, raiz: outroRepo, dirEntrega: join(outroRepo, '.harness/entregas/GM-99') } });
    assert.equal(r2.erro, 'outra_origem');
    const outraConta = join(a.base, 'outra-conta');
    mkdirSync(outraConta);
    const r3 = await cmdSessao(a, Q, 'assumir', { env: envQ(a, { CLAUDE_CONFIG_DIR: outraConta }) });
    assert.equal(r3.erro, 'outra_origem');
    // sessão com token: a dona da própria vaga não assume; uma cópia nem chega lá
    const r4 = await cmdSessao(a, A, 'assumir', { env: { ...env, ...envQ(a) } });
    assert.equal(r4.erro, 'sessao_de_vaga', JSON.stringify(r4));
    const C = new Sessao(a, 'claude-c9');
    const r5 = await cmdSessao(a, C, 'assumir', { env: { ...env, ...envQ(a) } });
    assert.equal(r5.erro, 'sessao_sem_posse');
    assert.equal(JSON.stringify(vigente(a)), antes);
    assert.equal(eventos(a).filter((e) => e.tipo === 'vaga.assumida').length, 0);
  });
});

test('sessoes-de-vaga-e-flag-sessao: comandos de estado recusam --sessao e a quem roda numa vaga', async () => {
  await caso(async (a) => {
    const { A, env, R } = await vagaAssumivel(a);
    for (const sub of ['abrir', 'fechar', 'recuperar', 'assumir']) {
      const r = await A.exec(env, { op: 'sessao', c: a.c, pos: [sub, 'vaga-a'], flags: { entrega: 'GM-99', assunto: 'x' } });
      assert.equal(r.erro, 'sessao_de_vaga', `${sub}: ${JSON.stringify(r)}`);
    }
    const reg = await A.exec(env, { op: 'vaga', c: a.c, pos: ['registrar', 'vaga-b'], flags: { raiz: a.clone } });
    assert.equal(reg.erro, 'sessao_de_vaga');
    for (const op of [{ op: 'sessao', pos: ['fechar', 'vaga-a'] }, { op: 'vaga', pos: ['listar'] }, { op: 'vaga', pos: ['registrar', 'vaga-b'] }]) {
      const r = await R.exec(a.env(), { ...op, c: a.c, flags: { sessao: 'x', raiz: a.clone } });
      assert.equal(r.rc, 2, JSON.stringify(r));
      assert.equal(r.erro, 'uso');
    }
    assert.equal(bgCalls(a).length, 0);
    // listar é leitura: roda em sessão de vaga
    assert.equal((await A.exec(env, { op: 'vaga', c: a.c, pos: ['listar'] })).ok, true);
  });
});

test('evento-sem-token-nem-caminho: registrar, abrir e fechar não deixam token, clone nem conta no diário nem nas respostas', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const saidas = [];
    saidas.push(await registrarVaga(a, R, { recursos: 'banco:piloto' }));
    const ab = await abrirVaga(a, R);
    saidas.push(ab);
    const token = vigente(a).reserva.token;
    saidas.push(await fecharVaga(a, R));
    saidas.push(await R.exec(a.env(), { op: 'vaga', c: a.c, pos: ['listar'] }));
    saidas.push(await abrirVaga(a, R, { env: { CLAUDE_CONFIG_DIR: join(a.base, 'x') } }));
    saidas.push(await cmdSessao(a, R, 'assumir'));
    assert.equal(ab.ok, true);
    const tudo = JSON.stringify([eventos(a), saidas]);
    for (const segredo of [token, a.clone, a.conta, a.estado, a.regRaiz]) assert.equal(tudo.includes(segredo), false, `vazou ${segredo.slice(-12)}`);
    assert.deepEqual(eventos(a).map((e) => e.tipo), ['vaga.registrada', 'vaga.aberta', 'vaga.fechada']);
    // as formas fechadas do T1 aceitam o que o T4 grava (o `append` do runner as conferiu)
    const lista = saidas[3];
    assert.deepEqual(lista.vagas.map((v) => [v.apelido, v.estado, v.mcp]), [['vaga-a', 'livre', false]]);
  });
});

// ── correção da rodada 1 (GM-31 T4) ─────────────────────────────────────────────────────────────────────────────────────────────

const todasAsChamadas = (a) => lerLinhas(join(a.fake, 'argv.jsonl'));
const tipoDaChamada = (x) => (x.argv.includes('--bg') ? 'bg' : x.argv[0]);
const falhada = (a, id) => ({ id, sessionId: `${id}-x`, name: 'GM-99 validação', cwd: a.clone, falhou: true, startedAt: 1 });
/** Uma reserva ocupada pronta, sem gravar: quem a grava é o gancho `trocar` do runner. */
const reservaAvulsa = (a, R, nome = 'GM-99 validação') => {
  const token = novoToken();
  return { token, reserva: { token, nome, entrega: 'GM-99', em: Date.now(), prazo: Date.now() + 60000, tentativas: 1, ids: [], regente: regenteDe(a, R) } };
};
const ocupadaAgora = (a) => { const v = vigente(a); return v !== null && v !== 'ilegivel' && V.ocupada(v.reserva); };
const novoClone = (a, nome) => {
  const d = join(a.base, nome);
  mkdirSync(d);
  git(d, 'init', '-q', '-b', 'main');
  return d;
};

test('conta-padrao-nunca-vira-caminho: regente sem CLAUDE_CONFIG_DIR passa o ambiente sem a variável a agents, --bg e stop; com ela, a mesma', async () => {
  const sem = { CLAUDE_CONFIG_DIR: undefined };
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    assert.equal((await R.exec(a.env(sem), { op: 'vaga', c: a.c, pos: ['registrar', 'vaga-a'], flags: { raiz: a.clone } })).ok, true);
    a.modo('duplicada');
    const r = await abrirVaga(a, R, { env: sem });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.copias_paradas, 1);
    const f = await fecharVaga(a, R, { env: sem });
    assert.equal(f.ok, true, JSON.stringify(f));
    const chamadas = todasAsChamadas(a);
    assert.deepEqual([...new Set(chamadas.map(tipoDaChamada))].sort(), ['agents', 'bg', 'stop']);
    assert.deepEqual(chamadas.filter((x) => x.cfg !== null), [], 'a conta padrão nunca vira caminho explícito');
  });
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    assert.equal((await registrarVaga(a, R)).ok, true);
    a.modo('duplicada');
    assert.equal((await abrirVaga(a, R)).ok, true);
    assert.equal((await fecharVaga(a, R)).ok, true);
    const chamadas = todasAsChamadas(a);
    assert.deepEqual([...new Set(chamadas.map(tipoDaChamada))].sort(), ['agents', 'bg', 'stop']);
    assert.deepEqual([...new Set(chamadas.map((x) => x.cfg))], [a.conta], 'com a variável na regente, a mesma vai a todas');
  });
});

test('abrir-teto-entre-processos: 5 gastas e 3 vagas juntas, em várias rodadas, nunca passa de 6 (processos reais)', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const apelidos = ['vaga-a', 'vaga-b', 'vaga-c'];
    for (const [i, ap] of apelidos.entries()) assert.equal((await registrarVaga(a, R, { raiz: i === 0 ? a.clone : novoClone(a, `clone-${i}`) }, ap)).ok, true);
    a.modo('fantasma');
    for (let rodada = 0; rodada < 3; rodada++) {
      writeFileSync(join(a.estado, 'aberturas.jsonl'), `${Array.from({ length: 5 }, () => JSON.stringify({ em: Date.now() - 1000 })).join('\n')}\n`, { mode: 0o600 });
      const antes = bgCalls(a).length;
      const barreira = Date.now() + 2500;
      const rs = await Promise.all(apelidos.map((ap, i) => abrirVaga(a, R, { apelido: ap, assunto: `r${rodada}v${i}`, cfg: { esperaPosse: 400, passo: 100, barreira } })));
      assert.equal(bgCalls(a).length - antes, 1, `rodada ${rodada}: ${JSON.stringify(rs)}`);
      assert.deepEqual(rs.map((r) => r.erro).sort(), ['abertura_incerta', 'teto_de_aberturas', 'teto_de_aberturas'], JSON.stringify(rs));
      for (const [i, r] of rs.entries()) {
        const ap = apelidos[i];
        if (r.erro === 'teto_de_aberturas') assert.deepEqual(vigente(a, ap).reserva, { livre: true }, 'a que perdeu solta a vaga');
        else assert.equal((await cmdSessao(a, R, 'recuperar', { apelido: ap })).ok, true);
      }
      // as 2 que passaram do teto desfazem a linha que reservaram: 2 `desfaz` por rodada, cada um de uma linha com id
      const linhas = readFileSync(join(a.estado, 'aberturas.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      const desfeitas = linhas.filter((l) => typeof l.desfaz === 'string').map((l) => l.desfaz);
      assert.equal(desfeitas.length, 2, `rodada ${rodada}: ${JSON.stringify(linhas)}`);
      for (const id of desfeitas) assert.equal(linhas.filter((l) => l.id === id).length, 1, 'o desfaz aponta uma linha reservada');
    }
  });
});

test('abrir-teto-linha-de-quem-morreu: só vale pela hora e a linha desfeita não conta', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const recente = (extra = {}) => JSON.stringify({ em: Date.now() - 1000, ...extra });
    const grava = (linhas) => writeFileSync(join(a.estado, 'aberturas.jsonl'), `${linhas.join('\n')}\n`, { mode: 0o600 });
    // a reserva de um processo que morreu antes de abrir, de mais de 1 h atrás, não prende o teto
    grava([...Array.from({ length: 5 }, () => recente()), JSON.stringify({ em: Date.now() - 2 * 3600 * 1000, id: 'morto' })]);
    const ok = await abrirVaga(a, R, { assunto: 'quinta' });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    await fecharVaga(a, R);
    // a linha desfeita (a que passou do teto e desistiu) não conta
    grava([...Array.from({ length: 5 }, () => recente()), recente({ id: 'desfeita' }), JSON.stringify({ desfaz: 'desfeita' })]);
    const depois = await abrirVaga(a, R, { assunto: 'sexta' });
    assert.equal(depois.ok, true, JSON.stringify(depois));
    await fecharVaga(a, R);
    // a de quem morreu há pouco conta: o teto vale
    grava([...Array.from({ length: 5 }, () => recente()), recente({ id: 'morto-agora' })]);
    assert.equal((await abrirVaga(a, R, { assunto: 'setima' })).erro, 'teto_de_aberturas');
  });
});

test('abrir-sem-resposta-nao-e-recusa: timeout ou rc diferente de 0 depois de abrir mantém a reserva, confere a lista e conta a tentativa', async () => {
  const cfg = { timeoutBg: 300, esperaPosse: 900, passo: 100 };
  // sessão abriu e o `--bg` estourou o tempo, sem o hook de início: incerta, com o id guardado e a vaga presa
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('sem_hook');
    writeFileSync(join(a.fake, 'bgfim'), 'trava');
    const r = await abrirVaga(a, R, { cfg });
    assert.equal(r.erro, 'abertura_incerta', JSON.stringify(r));
    const [s] = sessoesFalsas(a);
    const v = vigente(a).reserva;
    assert.equal(V.ocupada(v), true, 'a reserva fica');
    assert.deepEqual([v.tentativas, v.ids], [1, [s.id]], 'a tentativa conta e o id da sessão viva fica guardado');
    assert.equal(existsSync(join(a.estado, 'vaga-a.settings.json')), true);
    const outro = await abrirVaga(a, R, { assunto: 'outro assunto' });
    assert.equal(outro.erro, 'vaga_ocupada', 'outro assunto não abre a 2ª sessão');
    assert.equal(bgCalls(a).length, 1);
    const lista = await R.exec(a.env(), { op: 'vaga', c: a.c, pos: ['listar'] });
    assert.notEqual(lista.vagas[0].estado, 'livre');
  });
  // sessão abriu com o hook e o `--bg` saiu com rc 3 ou estourou o tempo: a posse chega e a abertura vale
  for (const fim of ['rc3', 'trava']) {
    await caso(async (a) => {
      const R = new Sessao(a, 'claude-r1');
      await registrarVaga(a, R);
      writeFileSync(join(a.fake, 'bgfim'), fim);
      const r = await abrirVaga(a, R, { cfg: { ...cfg, esperaPosse: 20000 } });
      assert.equal(r.ok, true, `${fim}: ${JSON.stringify(r)}`);
      assert.equal(r.tentativa, 1);
      assert.equal(V.ocupada(vigente(a).reserva), true);
      assert.equal(bgCalls(a).length, 1);
      assert.equal((await abrirVaga(a, R, { assunto: 'outro' })).erro, 'vaga_ocupada');
    });
  }
  // rc diferente de 0 sem abrir nada e sem falar de confiança: não é recusa provada
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('recusa_generica');
    const r = await abrirVaga(a, R, { cfg: { ...cfg, esperaPosse: 600 } });
    assert.equal(r.erro, 'abertura_incerta', JSON.stringify(r));
    const v = vigente(a).reserva;
    assert.equal(V.ocupada(v), true);
    assert.equal(v.tentativas, 1);
    const lista = await R.exec(a.env(), { op: 'vaga', c: a.c, pos: ['listar'] });
    assert.deepEqual(lista.vagas.map((x) => x.estado), ['incerta']);
    assert.equal(readFileSync(join(a.estado, 'aberturas.jsonl'), 'utf8').split('\n').filter(Boolean).length, 1, 'a abertura conta no teto');
    assert.equal((await cmdSessao(a, R, 'recuperar')).ok, true, 'vencido o prazo, sem sessão: solta');
  });
});

test('reserva-valida-desde: o limite da tentativa vigente é opcional, inteiro e não passa dos ids', () => {
  const base = ocupadaCom(['a-1', 'b-2'], { tentativas: 2 });
  assert.equal(V.reservaValida(base), true, 'formato antigo, sem o campo');
  assert.equal(V.reservaValida({ ...base, desde: 0 }), true);
  assert.equal(V.reservaValida({ ...base, desde: 2 }), true);
  for (const ruim of [3, -1, 1.5, '1', null]) assert.equal(V.reservaValida({ ...base, desde: ruim }), false, `desde ${JSON.stringify(ruim)}`);
  assert.deepEqual(V.idsAnteriores({ ...base, desde: 1 }), ['a-1']);
  assert.deepEqual(V.idsAnteriores(base), ['a-1', 'b-2'], 'sem o campo e na 2ª tentativa, nenhum id prova a tentativa vigente');
  assert.deepEqual(V.idsAnteriores(ocupadaCom(['a-1'], { tentativas: 1 })), [], 'sem o campo e na 1ª, todos são da vigente');
});

test('ids-por-tentativa: o id failed da 1ª não prova nada da 2ª, em recuperar e em fechar; fechar nunca devolve ok com sessão viva', async () => {
  // 2ª abertura no prazo, ainda sem entrada nova: as duas recusam e nada muda (com o campo e no formato antigo)
  for (const [sub, extra] of [['recuperar', { desde: 1 }], ['fechar', { desde: 1 }], ['recuperar', {}], ['fechar', {}]]) {
    await caso(async (a) => {
      const R = new Sessao(a, 'claude-r1');
      registroDireto(a);
      const { token } = reservar(a, { regente: regenteDe(a, R), tentativas: 2, ids: ['faaa1111'], extra });
      writeFileSync(join(a.estado, 'vaga-a.settings.json'), '{}');
      semear(a, [falhada(a, 'faaa1111')]);
      const r = await cmdSessao(a, R, sub);
      assert.equal(r.erro, 'prazo_nao_vencido', `${sub} ${JSON.stringify(extra)}: ${JSON.stringify(r)}`);
      assert.equal(vigente(a).reserva.token, token);
      assert.equal(existsSync(join(a.estado, 'vaga-a.settings.json')), true);
      assert.equal(stopCalls(a).length, 0);
    });
  }
  // a tentativa vigente falhou (entrada nova, state failed): as duas soltam
  for (const sub of ['recuperar', 'fechar']) {
    await caso(async (a) => {
      const R = new Sessao(a, 'claude-r1');
      registroDireto(a);
      reservar(a, { regente: regenteDe(a, R), tentativas: 2, ids: ['faaa1111', 'faab2222'], extra: { desde: 1 } });
      semear(a, [falhada(a, 'faaa1111'), falhada(a, 'faab2222')]);
      const r = await cmdSessao(a, R, sub);
      assert.equal(r.ok, true, `${sub}: ${JSON.stringify(r)}`);
      assert.deepEqual(vigente(a).reserva, { livre: true });
    });
  }
  // 2ª abertura interrompida antes de guardar o id: a sessão viva tem o nome e o cwd da vaga; recuperar recusa e fechar a para pelo id
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    registroDireto(a);
    reservar(a, { regente: regenteDe(a, R), tentativas: 2, ids: ['faaa1111'], extra: { desde: 1 } });
    const d = dorminhoco(a);
    semear(a, [falhada(a, 'faaa1111'), { id: 'eeee5555', sessionId: 'eeee5555-x', name: 'GM-99 validação', cwd: a.clone, pid: d.pid, startedAt: 1 }]);
    assert.equal((await cmdSessao(a, R, 'recuperar')).erro, 'sessao_viva');
    const f = await fecharVaga(a, R);
    assert.equal(f.ok, true, JSON.stringify(f));
    assert.deepEqual(stopCalls(a).map((x) => x.argv), [['stop', 'eeee5555']]);
    assert.equal(V.inicioDoProcesso(d.pid), null, 'a sessão morreu antes de a vaga ficar livre');
    assert.deepEqual(vigente(a).reserva, { livre: true });
  });
});

test('ids-por-tentativa-pelo-abrir-real: 1ª failed, 2ª em andamento no prazo; recuperar e fechar recusam, a reserva fica e desde é 1', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('failed');
    assert.equal((await abrirVaga(a, R, { cfg: { esperaPosse: 1500, passo: 100 } })).erro, 'abertura_falhou');
    assert.equal(vigente(a).reserva.desde, 0, 'na 1ª tentativa nenhum id é de tentativa anterior');
    a.modo('fantasma');
    const segunda = abrirVaga(a, R, { cfg: { esperaPosse: 4000, passo: 100 } });
    await esperarAte(() => bgCalls(a).length === 2);
    const { token } = vigente(a).reserva;
    const rec = await cmdSessao(a, R, 'recuperar');
    assert.equal(rec.erro, 'prazo_nao_vencido', JSON.stringify(rec));
    const fec = await fecharVaga(a, R);
    assert.equal(fec.erro, 'prazo_nao_vencido', JSON.stringify(fec));
    const v = vigente(a).reserva;
    assert.deepEqual([v.token, v.tentativas, v.desde, v.ids.length], [token, 2, 1, 1]);
    assert.equal(stopCalls(a).length, 0);
    assert.equal((await segunda).erro, 'abertura_incerta');
  });
});

test('abrir-trust-no-texto-nao-e-recusa: só o texto de recusa solta; a lista com entrada nova ou ilegível mantém a reserva', async () => {
  // o assunto tem "trust" e a saída repete o nome, com rc 3 depois de abrir: a posse chega e a abertura vale
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    writeFileSync(join(a.fake, 'bgfim'), 'rc3_nome');
    const r = await abrirVaga(a, R, { assunto: 'trust score', cfg: { esperaPosse: 20000, passo: 100 } });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(V.ocupada(vigente(a).reserva), true);
  });
  // "not trusted" com rc 3, mas a lista tem a sessão nova (nome e cwd): a reserva fica e a espera segue até incerta
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('sem_hook');
    writeFileSync(join(a.fake, 'bgfim'), 'rc3_nao_confiada');
    const r = await abrirVaga(a, R, { cfg: { esperaPosse: 900, passo: 100 } });
    assert.equal(r.erro, 'abertura_incerta', JSON.stringify(r));
    const v = vigente(a).reserva;
    assert.equal(V.ocupada(v), true);
    assert.equal(v.ids.length, 1);
  });
  // rc 3 sem abrir nada, com "trust" no texto mas sem ser a recusa de confiança: não é recusa provada
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('recusa_trust_no_texto');
    const r = await abrirVaga(a, R, { cfg: { esperaPosse: 600, passo: 100 } });
    assert.equal(r.erro, 'abertura_incerta', JSON.stringify(r));
    assert.equal(V.ocupada(vigente(a).reserva), true);
  });
  // "not trusted" sem sessão nova, mas a lista não volta: não há prova de recusa, a reserva fica
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('nao_confiada');
    const r = await abrirVaga(a, R, { cfg: { esperaPosse: 700, passo: 100, agentsFalha: { vezes: null } } });
    assert.equal(r.erro, 'abertura_incerta', JSON.stringify(r));
    assert.equal(V.ocupada(vigente(a).reserva), true);
    assert.equal(existsSync(join(a.estado, 'vaga-a.settings.json')), true);
  });
});

test('abrir-lista-falha-depois-do-bg: tolera até o prazo (no laço e no confirmar) e termina em abertura_incerta, nunca em "nada foi feito"', async () => {
  // a lista falha uma vez no laço e volta: a posse chega e a abertura vale
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const r = await abrirVaga(a, R, { cfg: { esperaPosse: 20000, passo: 100, agentsFalha: { vezes: 1 } } });
    assert.equal(r.ok, true, JSON.stringify(r));
  });
  // a falha cai na leitura do confirmar (a posse já gravada) e a lista volta
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const r = await abrirVaga(a, R, { cfg: { esperaPosse: 20000, passo: 100, agentsFalha: { vezes: 1, quando: 'confirmar' } } });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(eventos(a).filter((e) => e.tipo === 'vaga.aberta').length, 1);
  });
  // a lista nunca volta: incerta no prazo, com a reserva, o settings e a abertura contada
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const r = await abrirVaga(a, R, { cfg: { esperaPosse: 700, passo: 100, agentsFalha: { vezes: null } } });
    assert.equal(r.erro, 'abertura_incerta', JSON.stringify(r));
    const v = vigente(a).reserva;
    assert.deepEqual([V.ocupada(v), v.tentativas], [true, 1]);
    assert.equal(bgCalls(a).length, 1);
  });
  // a falha ANTES da reserva segue recusando na hora, sem abrir nada
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    writeFileSync(join(a.fake, 'agents'), 'rc1');
    const r = await abrirVaga(a, R);
    assert.equal(r.erro, 'agents_ilegivel', JSON.stringify(r));
    assert.equal(bgCalls(a).length, 0);
    assert.equal(vigente(a), null);
  });
});

test('abrir-recusa-na-2a-devolve-a-reserva-anterior: confiança, teto e settings voltam a 1ª tentativa com ids e regente; na 1ª a vaga fica livre', async () => {
  const cfg = { esperaPosse: 1500, passo: 100 };
  const recusas = {
    confianca: { prepara: (a) => a.modo('nao_confiada'), erro: 'pasta_sem_confianca', cfg },
    teto: { prepara: (a) => a.modo('normal'), erro: 'teto_de_aberturas', cfg: { ...cfg, encherTeto: 6 } },
    settings: { prepara: (a) => { a.modo('normal'); unlinkSync(join(a.estado, 'vaga-a.settings.json')); mkdirSync(join(a.estado, 'vaga-a.settings.json')); }, erro: 'settings_nao_gravado', cfg },
  };
  for (const [nome, { prepara, erro, cfg: cfgRecusa }] of Object.entries(recusas)) {
    await caso(async (a) => {
      const R = new Sessao(a, 'claude-r1');
      await registrarVaga(a, R);
      a.modo('failed');
      assert.equal((await abrirVaga(a, R, { cfg })).erro, 'abertura_falhou');
      const antes = vigente(a).reserva;
      prepara(a);
      const r = await abrirVaga(a, R, { cfg: cfgRecusa });
      assert.equal(r.erro, erro, `${nome}: ${JSON.stringify(r)}`);
      const v = vigente(a).reserva;
      assert.deepEqual([v.token, v.tentativas, v.ids, v.regente], [antes.token, 1, antes.ids, antes.regente], `${nome}: a reserva da 1ª volta com a contagem, os ids e a regente`);
      // a próxima abertura é a 2ª, não a 1ª de novo
      a.modo('failed');
      if (nome === 'settings') { rmSync(join(a.estado, 'vaga-a.settings.json'), { recursive: true }); }
      if (nome === 'teto') writeFileSync(join(a.estado, 'aberturas.jsonl'), '', { mode: 0o600 });
      const seguinte = await abrirVaga(a, R, { cfg });
      assert.equal(seguinte.erro, 'abertura_falhou', `${nome}: ${JSON.stringify(seguinte)}`);
      assert.match(seguinte.mensagem, /tentativa 2 de 2/);
      assert.equal(vigente(a).reserva.tentativas, 2);
    });
  }
  // na 1ª tentativa a recusa segue soltando a vaga
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const r = await abrirVaga(a, R, { cfg: { ...cfg, encherTeto: 6 } });
    assert.equal(r.erro, 'teto_de_aberturas', JSON.stringify(r));
    assert.deepEqual(vigente(a).reserva, { livre: true });
  });
});

test('abrir-2a-com-falha-de-lista-e-recusa: a combinação (lista que cai, recusa, prazo) deixa a reserva da 1ª e conta uma tentativa só', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('failed');
    assert.equal((await abrirVaga(a, R, { cfg: { esperaPosse: 1500, passo: 100 } })).erro, 'abertura_falhou');
    const antes = vigente(a).reserva;
    // 2ª: "not trusted", mas a lista não volta: sem prova de recusa, a reserva da 2ª fica e termina incerta
    a.modo('nao_confiada');
    const incerta = await abrirVaga(a, R, { cfg: { esperaPosse: 700, passo: 100, agentsFalha: { vezes: null } } });
    assert.equal(incerta.erro, 'abertura_incerta', JSON.stringify(incerta));
    const v = vigente(a).reserva;
    assert.deepEqual([v.token === antes.token, v.tentativas, v.desde, v.ids], [false, 2, 1, antes.ids]);
    // vencido o prazo e sem entrada nova, recuperar solta
    assert.equal((await cmdSessao(a, R, 'recuperar')).ok, true);
  });
});

test('fechar-viva-so-da-tentativa-anterior-no-prazo: a 2ª pode estar subindo, então fechar recusa e não para a antiga', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    registroDireto(a);
    const { token } = reservar(a, { regente: regenteDe(a, R), tentativas: 2, ids: ['faaa1111'], extra: { desde: 1 } });
    const d = dorminhoco(a);
    semear(a, [{ id: 'faaa1111', sessionId: 'faaa1111-x', name: 'GM-99 validação', cwd: a.clone, pid: d.pid, startedAt: 1 }]);
    const f = await fecharVaga(a, R);
    assert.equal(f.erro, 'prazo_nao_vencido', JSON.stringify(f));
    assert.equal(vigente(a).reserva.token, token);
    assert.equal(stopCalls(a).length, 0);
    assert.notEqual(V.inicioDoProcesso(d.pid), null, 'a sessão antiga segue viva');
    // a viva é da tentativa vigente (id fora dos anteriores): fechar para e solta
    semear(a, [{ id: 'fbbb2222', sessionId: 'fbbb2222-x', name: 'GM-99 validação', cwd: a.clone, pid: d.pid, startedAt: 2 }]);
    assert.equal((await fecharVaga(a, R)).ok, true);
  });
});

test('vaga-listar-por-tentativa: o failed da 1ª não faz a 2ª parecer falhada; só entrada nova failed diz falhou', async () => {
  const estado = async (a, R) => (await R.exec(a.env(), { op: 'vaga', c: a.c, pos: ['listar'] })).vagas[0].estado;
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    registroDireto(a);
    reservar(a, { regente: regenteDe(a, R), tentativas: 2, ids: ['faaa1111'], extra: { desde: 1 } });
    semear(a, [falhada(a, 'faaa1111')]);
    assert.equal(await estado(a, R), 'reservada', 'no prazo, só o failed da 1ª');
    semear(a, [falhada(a, 'faab2222')]);
    assert.equal(await estado(a, R), 'falhou', 'a entrada nova failed é da 2ª');
  });
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    registroDireto(a);
    reservar(a, { regente: regenteDe(a, R), tentativas: 2, ids: ['faaa1111'], prazoEm: -1000, extra: { desde: 1 } });
    semear(a, [falhada(a, 'faaa1111')]);
    assert.equal(await estado(a, R), 'incerta', 'vencido o prazo, só o failed da 1ª');
  });
});

test('vaga-mudou-na-liberacao: a reserva trocada entre a leitura e o liberar recusa e deixa o settings e a posse da nova', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    registroDireto(a);
    reservar(a, { regente: regenteDe(a, R), prazoEm: -1000 });
    const nova = reservaAvulsa(a, R);
    writeFileSync(join(a.estado, 'vaga-a.settings.json'), '{"da":"nova"}');
    assert.equal(V.criarExclusivo(V.arqPosse(a.estado, 'vaga-a', nova.token), { token: nova.token, id: 'nova1111', sessao: 'nova1111-x', pid: process.pid, inicio: V.inicioDoProcesso(process.pid) }), true);
    const r = await cmdSessao(a, R, 'recuperar', { cfg: { trocar: { quando: 'agents', apelido: 'vaga-a', reserva: nova.reserva } } });
    assert.equal(r.erro, 'vaga_mudou', JSON.stringify(r));
    assert.equal(vigente(a).reserva.token, nova.token);
    assert.equal(existsSync(join(a.estado, 'vaga-a.settings.json')), true);
    assert.notEqual(posseDe(a, nova.token), null);
    assert.equal(eventos(a).filter((e) => e.tipo === 'vaga.recuperada').length, 0);
  });
});

test('abrir-recusa-provada-nao-apaga-settings-de-outra-reserva: se a reserva já não é a deste token, nada é apagado', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    a.modo('nao_confiada');
    const outra = reservaAvulsa(a, R, 'GM-99 de outra');
    const r = await abrirVaga(a, R, { cfg: { trocar: { quando: 'bg', apelido: 'vaga-a', reserva: outra.reserva } } });
    assert.equal(r.erro, 'pasta_sem_confianca', JSON.stringify(r));
    assert.equal(vigente(a).reserva.token, outra.token, 'a reserva da outra fica');
    assert.equal(existsSync(join(a.estado, 'vaga-a.settings.json')), true, 'o settings dela fica');
  });
});

test('registrar-raiz-repetida: a mesma raiz não se registra com 2 apelidos', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    assert.equal((await registrarVaga(a, R)).ok, true);
    const outra = await registrarVaga(a, R, {}, 'vaga-b');
    assert.equal(outra.erro, 'raiz_ja_registrada', JSON.stringify(outra));
    assert.match(outra.mensagem, /vaga-a/);
    assert.equal(existsSync(join(a.estado, 'vaga-b.json')), false);
    assert.equal((await registrarVaga(a, R)).erro, 'vaga_ja_registrada', 'o mesmo apelido segue com o seu erro');
    assert.equal((await registrarVaga(a, R, { raiz: novoClone(a, 'clone-b') }, 'vaga-b')).ok, true, 'outra raiz passa');
  });
});

test('abrir-mcp-sumiu: a mensagem diz o passo que funciona (recolocar o arquivo) e a vaga abre depois', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const mcp = join(a.clone, 'mcp.json');
    writeFileSync(mcp, '{"mcpServers":{}}');
    assert.equal((await registrarVaga(a, R, { mcp })).ok, true);
    unlinkSync(mcp);
    const r = await abrirVaga(a, R);
    assert.equal(r.erro, 'mcp_fora_da_raiz', JSON.stringify(r));
    assert.match(r.mensagem, /recoloque/);
    assert.doesNotMatch(r.mensagem, /registre a vaga de novo/);
    assert.equal((await registrarVaga(a, R)).erro, 'vaga_ja_registrada', 'o registro não se refaz: o passo é recolocar');
    writeFileSync(mcp, '{"mcpServers":{}}');
    assert.equal((await abrirVaga(a, R)).ok, true);
  });
});

// ── `ps` travado: o limite fica abaixo do limite do hook (5 s) ───────────────────────────────────────────────────────────────────

/** Um `ps` falso que trava (`exec sleep`), só no PATH deste processo, durante `fn`. */
function comPsTravado(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'gm31-ps-'));
  writeFileSync(join(dir, 'ps'), '#!/bin/sh\nexec sleep 30\n');
  chmodSync(join(dir, 'ps'), 0o755);
  const antes = process.env.PATH;
  process.env.PATH = `${dir}:${antes}`;
  const t0 = Date.now();
  try { return { r: fn(), ms: Date.now() - t0 }; } finally { process.env.PATH = antes; }
}

test('ps-travado-limite: o `ps` que trava vira ilegível em até 1,5 s por chamada (lerProcesso e processoDaSessao), nunca perto dos 5 s do hook', () => {
  const a = comPsTravado(() => V.lerProcesso(process.pid));
  assert.deepEqual(a.r, { estado: 'ilegivel' });
  assert.ok(a.ms >= 1000 && a.ms < 2500, `lerProcesso: ${a.ms} ms`);
  const b = comPsTravado(() => V.processoDaSessao({}));
  assert.equal(b.r, null);
  assert.ok(b.ms >= 1000 && b.ms < 2500, `processoDaSessao: ${b.ms} ms`);
  const c = comPsTravado(() => V.processoMorto({ pid: process.pid, inicio: 'x' }));
  assert.equal(c.r, false, 'processo que não se lê conta como vivo');
});

// ── GM-27 T38 (REQ-DNO-1): uma leitura de processos para qualquer número de donas ─────────────────────────────────────────────────

/** Um `ps` falso que registra cada chamada em `log` e responde com o `ps` de verdade, só no PATH deste processo, durante `fn`. */
function comPsContado(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'gm27-ps-'));
  const log = join(dir, 'log');
  writeFileSync(join(dir, 'ps'), `#!/bin/sh\necho "$*" >> "${log}"\nexec /bin/ps "$@"\n`);
  chmodSync(join(dir, 'ps'), 0o755);
  const antes = process.env.PATH;
  process.env.PATH = `${dir}:${antes}`;
  const chamadas = () => { try { return readFileSync(log, 'utf8').split('\n').filter(Boolean); } catch { return []; } };
  try { return fn(chamadas); } finally { process.env.PATH = antes; }
}

const PS_TABELA = '-A -o pid=,ppid=,lstart=,comm=';

test('um-ps-para-n-donas: a tabela é 1 `ps`; N donas lidas na tabela pronta não rodam nenhum outro; sem tabela, cada leitura é 1 `ps`, nunca `-p`', async () => {
  const procs = Array.from({ length: 5 }, () => dorminhoco({ extras: [] }));
  const inicios = [];
  for (const p of procs) inicios.push(await esperarAte(() => V.inicioDoProcesso(p.pid)));
  try {
    comPsContado((chamadas) => {
      const tabela = V.tabelaDeProcessos();
      assert.deepEqual(chamadas(), [PS_TABELA], 'a tabela é UM ps, com o início na mesma saída');
      procs.forEach((p, i) => {
        const reg = { sessao: 'S1', pid: p.pid, inicio: inicios[i] };
        assert.deepEqual(V.lerProcesso(p.pid, tabela), { estado: 'vivo', inicio: inicios[i] });
        assert.equal(V.processoMorto(reg, tabela), false);
        assert.equal(V.inicioDoProcesso(p.pid, tabela), inicios[i]);
        assert.equal(V.identidade(reg, { sessao: 'S1', pid: p.pid + 100000, inicio: 'x' }, tabela), 'outra', 'dona viva: mesma conversa em outro processo é cópia');
      });
      assert.equal(chamadas().length, 1, '5 donas, 1 ps');
      // sem tabela pronta: cada leitura é 1 `ps -A`; nunca `ps -p`
      V.processoMorto({ pid: procs[0].pid, inicio: inicios[0] });
      assert.equal(chamadas().length, 2);
      assert.ok(chamadas().every((l) => l === PS_TABELA), chamadas().join(' | '));
    });
    // as 5 morrem: 1 leitura nova diz que as 5 estão mortas
    for (const p of procs) p.kill('SIGKILL');
    await Promise.all(procs.map((p) => new Promise((x) => (p.exitCode !== null || p.signalCode !== null ? x() : p.on('exit', x)))));
    comPsContado((chamadas) => {
      const tabela = V.tabelaDeProcessos();
      procs.forEach((p, i) => assert.equal(V.processoMorto({ pid: p.pid, inicio: inicios[i] }, tabela), true));
      assert.equal(chamadas().length, 1);
    });
  } finally {
    for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* já saiu */ } }
  }
});

test('um-ps-para-n-donas (vaga listar): 4 vagas com dona, 2 delas mortas, e a listagem roda 1 `ps` só', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const donas = [];
    for (let i = 0; i < 4; i++) {
      const apelido = `vaga-${i}`;
      registroDireto(a, apelido);
      const d = dorminhoco(a);
      const inicio = await esperarAte(() => V.inicioDoProcesso(d.pid));
      const { token } = reservar(a, { apelido, regente: regenteDe(a, R) });
      assert.equal(V.criarExclusivo(V.arqPosse(a.estado, apelido, token), { token, id: `dona000${i}`, sessao: `dona-${i}`, pid: d.pid, inicio }), true);
      donas.push(d);
    }
    for (const d of donas.slice(2)) { d.kill('SIGKILL'); await new Promise((x) => (d.exitCode !== null || d.signalCode !== null ? x() : d.on('exit', x))); }
    const log = join(a.base, 'ps.log');
    psCfg(a, 'log', log);
    const r = await R.exec(a.env({}, { ps: true }), { op: 'vaga', c: a.c, pos: ['listar'], flags: {} });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.vagas.map((v) => [v.apelido, v.estado]), [['vaga-0', 'viva'], ['vaga-1', 'viva'], ['vaga-2', 'orfa'], ['vaga-3', 'orfa']]);
    const linhas = readFileSync(log, 'utf8').split('\n').filter(Boolean);
    assert.deepEqual(linhas, [PS_TABELA], `4 donas, 1 ps: ${linhas.join(' | ')}`);
  });
});

test('inicio-em-outro-idioma: a tabela sai com LC_ALL=C e TZ=UTC, igual com o ambiente em japonês ou em outro fuso', async () => {
  const p = dorminhoco({ extras: [] });
  try {
    const base = await esperarAte(() => V.inicioDoProcesso(p.pid));
    const cru = spawnSync('ps', ['-o', 'lstart=', '-p', String(p.pid)], { encoding: 'utf8', env: { PATH: process.env.PATH, LC_ALL: 'C', TZ: 'UTC' } }).stdout.trim().replace(/\s+/g, ' ');
    assert.equal(base, cru);
    const guardado = { TZ: process.env.TZ, LC_ALL: process.env.LC_ALL, LANG: process.env.LANG };
    try {
      for (const extra of [{ TZ: 'Asia/Tokyo', LC_ALL: 'ja_JP.UTF-8', LANG: 'ja_JP.UTF-8' }, { TZ: 'America/Sao_Paulo', LC_ALL: 'pt_BR.UTF-8', LANG: 'pt_BR.UTF-8' }]) {
        Object.assign(process.env, extra);
        assert.equal(V.tabelaDeProcessos()?.get(p.pid)?.inicio, base, JSON.stringify(extra));
        assert.equal(V.inicioDoProcesso(p.pid), base, JSON.stringify(extra));
      }
    } finally {
      for (const [k, v] of Object.entries(guardado)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  } finally { p.kill('SIGKILL'); }
});

test('tabela-ilegivel: ps que estoura, sai com erro ou devolve linha sem pid ⇒ tabela nula, e ninguém é dado como morto; linha torta de 1 pid só torna esse pid ilegível', () => {
  const rodando = (corpo, fn) => {
    const dir = mkdtempSync(join(tmpdir(), 'gm27-ps-'));
    writeFileSync(join(dir, 'ps'), `#!/bin/sh\n${corpo}\n`);
    chmodSync(join(dir, 'ps'), 0o755);
    const antes = process.env.PATH;
    process.env.PATH = `${dir}:${antes}`;
    try { return fn(); } finally { process.env.PATH = antes; }
  };
  const reg = { pid: process.pid, inicio: V.inicioDoProcesso(process.pid) };
  for (const [nome, corpo] of [['rc 2 e erro', 'echo erro >&2; exit 2'], ['saída vazia', 'exit 0'], ['linha sem pid', 'echo "lixo qualquer"; exit 0'], ['linha sem pid entre linhas boas (com o próprio processo na tabela)', `printf '%s\\n' '  10     1 Sat Dec 19 10:00:00 2026 /sbin/launchd' '${process.pid}    10 Sat Dec  5 09:01:02 2026 node' 'lixo qualquer'`], ['trava', 'exec sleep 30']]) {
    rodando(corpo, () => {
      assert.equal(V.tabelaDeProcessos(), null, nome);
      assert.equal(V.processoMorto(reg), false, `${nome}: não lido conta como vivo`);
      assert.deepEqual(V.lerProcesso(process.pid), { estado: 'ilegivel' }, nome);
      assert.equal(V.processoDaSessao({}), null, nome);
    });
  }
  // 2 linhas boas e 1 com pid mas o resto torto: o pid torto é ilegível (nunca morto), os outros seguem lidos
  rodando(`printf '%s\\n' '  10     1 Sat Dec 19 10:00:00 2026 /sbin/launchd' '  11    10 ?? ?? comm' '  12    10 Sat Dec  5 09:01:02 2026 /x/Claude Helper' '${process.pid}    10 Sat Dec  5 09:01:02 2026 node'`, () => {
    const t = V.tabelaDeProcessos();
    assert.notEqual(t, null, 'a tabela traz o próprio processo: está inteira');
    assert.equal(t.size, 4);
    assert.deepEqual(V.lerProcesso(10, t), { estado: 'vivo', inicio: 'Sat Dec 19 10:00:00 2026' });
    assert.deepEqual(V.lerProcesso(11, t), { estado: 'ilegivel' });
    assert.deepEqual(V.lerProcesso(12, t), { estado: 'vivo', inicio: 'Sat Dec 5 09:01:02 2026' }, 'espaços do início normalizados; nome com espaço');
    assert.equal(t.get(12).comm, '/x/Claude Helper');
    assert.deepEqual(V.lerProcesso(99, t), { estado: 'morto' });
  });
});

test('iterm-nao-e-claude: iTermServer-3.7.7 não é nome de claude, nem na regra nem na busca da dona; claude, claude-* e a versão pura são', async () => {
  for (const nome of ['iTermServer-3.7.7', '/Applications/iTerm.app/Contents/MacOS/iTermServer-3.7.7', 'foo-1.2.3', 'claudex', 'claude2', 'xclaude', '2.1.352-beta', '1.2']) assert.equal(V.nomeDoClaude(nome), false, nome);
  for (const nome of ['claude', '/usr/local/bin/claude', 'claude-r1', 'claude s1', '2.1.352', '/home/u/.local/share/claude/versions/2.1.352']) assert.equal(V.nomeDoClaude(nome), true, nome);
  await caso(async (a) => {
    const I = new Sessao(a, 'iTermServer-3.7.7');
    // dentro do Claude há um `claude` de verdade acima do teste: ele pode ser achado, mas nunca o processo com nome de iTerm
    assert.notEqual((await I.exec(a.env(), { op: 'processo' })).proc?.pid, I.pid, 'processo com esse nome não é a sessão');
    const C = new Sessao(a, 'claude-r1');
    assert.equal((await C.exec(a.env(), { op: 'processo' })).proc.pid, C.pid, 'controle: com nome de claude a sessão é achada');
  });
});

test('app-claude-nao-e-claude: Claude e Claude Helper (o app) não são claude: a caixa conta', async () => {
  for (const nome of ['Claude', 'Claude Helper', 'CLAUDE', 'Claude-r1', '/Applications/Claude.app/Contents/MacOS/Claude', '/Applications/Claude.app/Contents/Frameworks/Claude Helper.app/Contents/MacOS/Claude Helper']) assert.equal(V.nomeDoClaude(nome), false, nome);
  await caso(async (a) => {
    for (const nome of ['Claude', 'Claude Helper']) {
      const S = new Sessao(a, nome);
      assert.notEqual((await S.exec(a.env(), { op: 'processo' })).proc?.pid, S.pid, `${nome}: o app não é a sessão`);
    }
    const C = new Sessao(a, 'claude-r1');
    assert.equal((await C.exec(a.env(), { op: 'processo' })).proc.pid, C.pid, 'controle: com nome de claude a sessão é achada');
  });
});

test('vaga-igual-depois-da-troca: dona, cópia e retomada dão o mesmo que antes, com 1 `ps` por consulta (nenhum `ps -p`)', async () => {
  await caso(async (a) => {
    const { A, token, sessao } = await dona(a);
    const log = join(a.base, 'ps.log');
    psCfg(a, 'log', log);
    const env = a.env(comToken(token), { ps: true });
    const conta = () => { try { return readFileSync(log, 'utf8').split('\n').filter(Boolean); } catch { return []; } };
    const consulta = async (S, op) => { writeFileSync(log, ''); const r = await S.exec(env, op); const l = conta(); assert.ok(l.length >= 1 && l.every((x) => x === PS_TABELA), `${S.nome}: ${l.join(' | ')}`); return { r, ps: l.length }; };
    const dela = await consulta(A, { op: 'situacao' });
    // o runner de `situacao` consulta 2 vezes (situacaoDaVaga e podeTrabalhar): 1 `ps` por consulta
    assert.deepEqual([dela.r.situacao, dela.r.pode, dela.ps], ['dona', true, 2]);
    const C = new Sessao(a, 'claude-c1');
    const copia = await consulta(C, { op: 'situacao', sessao });
    assert.deepEqual([copia.r.situacao, copia.r.pode, copia.ps], ['copia', false, 2], 'mesma conversa com a dona viva: cópia, com 1 tabela por consulta');
    await A.encerrar();
    const E = new Sessao(a, 'claude-e1');
    const retomada = await consulta(E, { op: 'situacao', sessao });
    assert.deepEqual([retomada.r.situacao, retomada.r.pode, retomada.ps], ['retomada', false, 2], 'a retomada lê a tabela uma vez, não duas');
    const outra = await consulta(E, { op: 'situacao', sessao: 'outra-conversa-9' });
    assert.equal(outra.r.situacao, 'copia', 'outra conversa com a dona morta: não é retomada');
  });
});

test('sessao-sem-id-aparece (abrir): a regente de terminal, sem id em `claude agents`, é achada pelo sessionId e dá o processo', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    psCfg(a, 'sem_nomes', '1');
    const semNomes = { PATH: a.env({}, { ps: true }).PATH };
    const d = dorminhoco(a);
    await esperarAte(() => V.inicioDoProcesso(d.pid));
    semear(a, [{ sessionId: 'regente-1', name: 'terminal', cwd: a.regRaiz, pid: d.pid, startedAt: 1 }]);
    assert.equal(sessoesFalsas(a).at(-1).id, undefined, 'a entrada semeada não tem id');
    const r = await abrirVaga(a, R, { env: semNomes });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(vigente(a).reserva.regente.pid, d.pid);
  });
});

test('sessao-sem-id-aparece (assumir): a regente de terminal viva, sem id, segura a vaga', async () => {
  await caso(async (a) => {
    const { R } = await vagaAssumivel(a);
    const Q = new Sessao(a, 'claude-q1');
    await R.encerrar();
    const d = dorminhoco(a);
    await esperarAte(() => V.inicioDoProcesso(d.pid));
    semear(a, [{ sessionId: 'regente-1', name: 'terminal', cwd: a.regRaiz, pid: d.pid, startedAt: 1 }]);
    assert.equal((await cmdSessao(a, Q, 'assumir', { env: envQ(a) })).erro, 'regente_viva', 'a conversa dela está viva em outro processo, mesmo sem id');
    writeFileSync(join(a.fake, 'sessoes.json'), '[]');
    assert.equal((await cmdSessao(a, Q, 'assumir', { env: envQ(a) })).ok, true);
  });
});

test('conta-ilegivel-e-dita (vaga listar): claude agents que falha ou devolve lixo vira aviso com estado desconhecido, nunca lista vazia que daria vaga livre ou órfã', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    registroDireto(a, 'vaga-0');
    reservar(a, { apelido: 'vaga-0', regente: regenteDe(a, R) });
    for (const modo of ['rc1', 'lixo']) {
      writeFileSync(join(a.fake, 'agents'), modo);
      const r = await R.exec(a.env(), { op: 'vaga', c: a.c, pos: ['listar'], flags: {} });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.deepEqual(r.vagas.map((v) => v.estado), ['desconhecido'], modo);
      assert.match(r.aviso, /claude agents/, modo);
    }
    writeFileSync(join(a.fake, 'agents'), 'ok');
    const bom = await R.exec(a.env(), { op: 'vaga', c: a.c, pos: ['listar'], flags: {} });
    assert.equal(bom.aviso, undefined);
    assert.notEqual(bom.vagas[0].estado, 'desconhecido');
  });
});

// ── GM-27 T38 r1: a tabela que julga a morte vem DEPOIS do registro que ela julga; linha torta na cadeia; tabela cortada; só `listarSessoes` filtra por `id` ──────

/**
 * `ps` falso, só no PATH deste processo, durante `fn`. Na 1ª chamada (a foto): responde com a tabela SEM a linha de `rival`, e só então liga `stage` em `destino`
 * (o rival nasce e grava depois da foto, antes de a foto voltar). Da 2ª em diante responde com a tabela de verdade, onde o rival aparece vivo.
 */
function comFotoSemRival({ rival, stage, destino }, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'gm27-foto-'));
  writeFileSync(join(dir, 'rival'), String(rival));
  writeFileSync(join(dir, 'stage'), readFileSync(stage));
  chmodSync(join(dir, 'stage'), 0o600);
  writeFileSync(join(dir, 'destino'), destino);
  writeFileSync(join(dir, 'ps'), `#!/bin/sh
D="${dir}"
echo "$*" >> "$D/log"
if [ ! -f "$D/foto" ]; then
  : > "$D/foto"
  S=$(/bin/ps "$@" | awk -v R="$(cat "$D/rival")" '$1 != R')
  ln "$D/stage" "$(cat "$D/destino")" 2>/dev/null
  printf '%s\\n' "$S"
  exit 0
fi
exec /bin/ps "$@"
`);
  chmodSync(join(dir, 'ps'), 0o755);
  const antes = process.env.PATH;
  process.env.PATH = `${dir}:${antes}`;
  try { return fn(() => readFileSync(join(dir, 'log'), 'utf8').split('\n').filter(Boolean)); } finally { process.env.PATH = antes; }
}

async function rivalVivo(a) {
  const p = dorminhoco(a);
  const inicio = await esperarAte(() => V.inicioDoProcesso(p.pid));
  return { pid: p.pid, inicio, proc: p };
}

test('rival-nasce-depois-da-foto (posse): a outra sessão da mesma conversa grava a posse enquanto a tabela é lida; a viva não perde a vaga', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const rival = await rivalVivo(a);
    registroDireto(a);
    const { token } = reservar(a, { regente: regenteDe(a, R) });
    const stage = join(a.base, 'stage-posse.json');
    const posseRival = { token, id: 'conv-001', sessao: 'conv-001-aaaa', pid: rival.pid, inicio: rival.inicio };
    writeFileSync(stage, JSON.stringify(posseRival), { mode: 0o600 });
    const env = { GABARITO_ESTADO_DIR: a.estado, GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: token };
    const alvo = V.arqPosse(a.estado, 'vaga-a', token);
    const r = comFotoSemRival({ rival: rival.pid, stage, destino: alvo }, (chamadas) => {
      const out = V.tomarOuRenovarPosse({ env, sessao: 'conv-001-aaaa', origem: 'resume', pid: process.pid });
      assert.deepEqual(chamadas().filter((l) => l === PS_TABELA).length >= 2, true, 'a foto e a leitura depois do registro: pelo menos 2 tabelas');
      return out;
    });
    assert.deepEqual(r, { posse: 'recusada', motivo: 'copia' }, 'o rival está vivo: quem chegou depois da foto é cópia');
    assert.deepEqual(V.lerPosseDoToken(a.estado, 'vaga-a', token), { ...posseRival }, 'a posse segue sendo a do rival vivo');
    // controle: com o rival morto a mesma conversa retoma (a prova não é vazia)
    rival.proc.kill('SIGKILL');
    await new Promise((x) => (rival.proc.exitCode !== null || rival.proc.signalCode !== null ? x() : rival.proc.on('exit', x)));
    const depois = V.tomarOuRenovarPosse({ env, sessao: 'conv-001-aaaa', origem: 'resume', pid: process.pid });
    assert.deepEqual(depois, { posse: 'minha' });
    assert.equal(V.lerPosseDoToken(a.estado, 'vaga-a', token).pid, process.pid);
  });
});

test('rival-nasce-depois-da-foto (regente): a regente da mesma conversa grava a reserva enquanto a tabela é lida; a viva não perde a regência', async () => {
  await caso(async (a) => {
    const morto = dorminhoco(a);
    const inicioMorto = await esperarAte(() => V.inicioDoProcesso(morto.pid));
    morto.kill('SIGKILL');
    await new Promise((x) => (morto.exitCode !== null || morto.signalCode !== null ? x() : morto.on('exit', x)));
    const rival = await rivalVivo(a);
    registroDireto(a);
    const base = { sessao: 'conv-777', entrega: 'GM-99', repo: a.regRaiz, conta: a.conta };
    const { reserva } = reservar(a, { regente: { ...base, pid: morto.pid, inicio: inicioMorto } });
    const stage = join(a.base, 'stage-reserva.json');
    const regenteRival = { ...base, pid: rival.pid, inicio: rival.inicio };
    writeFileSync(stage, JSON.stringify({ ...reserva, regente: regenteRival }), { mode: 0o600 });
    const alvo = join(a.estado, 'vaga-a.reserva.2.json');
    assert.equal(existsSync(alvo), false);
    const n = comFotoSemRival({ rival: rival.pid, stage, destino: alvo }, () => V.renovarRegente({ env: a.estadoEnv, sessao: 'conv-777', pid: process.pid }));
    assert.equal(n, 0, 'o rival está vivo: a regência não é tomada');
    const v = V.lerReserva(a.estado, 'vaga-a');
    assert.equal(v.n, 2, 'nenhuma geração nova');
    assert.deepEqual(v.reserva.regente, regenteRival);
    // controle: rival morto, a mesma conversa retoma a regência
    rival.proc.kill('SIGKILL');
    await new Promise((x) => (rival.proc.exitCode !== null || rival.proc.signalCode !== null ? x() : rival.proc.on('exit', x)));
    assert.equal(V.renovarRegente({ env: a.estadoEnv, sessao: 'conv-777', pid: process.pid }), 1);
    assert.equal(V.lerReserva(a.estado, 'vaga-a').reserva.regente.pid, process.pid);
  });
});

/** Um `ps` falso que responde `linhas` (mais a linha do próprio processo, se `proprio`), só no PATH deste processo, durante `fn`. */
function comTabelaFalsa(linhas, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'gm27-tab-'));
  writeFileSync(join(dir, 'saida'), `${linhas.join('\n')}\n`);
  writeFileSync(join(dir, 'ps'), `#!/bin/sh\ncat "${join(dir, 'saida')}"\n`);
  chmodSync(join(dir, 'ps'), 0o755);
  const antes = process.env.PATH;
  process.env.PATH = `${dir}:${antes}`;
  try { return fn(); } finally { process.env.PATH = antes; }
}
const LS = 'Mon Jan  1 00:00:00 2001';
const lin = (pid, ppid, comm) => `${pid} ${ppid} ${LS}${comm === undefined ? '' : ` ${comm}`}`;
const torta = (pid, ppid) => `${pid} ${ppid} lixo-no-lugar-do-inicio`;

test('ancestral-ilegivel-nao-e-pulado: a linha torta antes do 1º claude da cadeia dá null, e a cópia nunca vira dona', () => {
  const eu = process.pid;
  const dona = 5001;
  const filho = 5002;
  const boa = [lin(1, 0, 'launchd'), lin(dona, 1, 'claude'), lin(filho, dona, 'claude-r1'), lin(eu, filho, 'node')];
  assert.deepEqual(comTabelaFalsa(boa, () => V.processoDaSessao({}))?.pid, filho, 'controle: com todas as linhas boas, o claude mais próximo é o filho');
  // torta a linha do filho `claude`: não sobe até a dona (5001)
  assert.equal(comTabelaFalsa([lin(1, 0, 'launchd'), lin(dona, 1, 'claude'), torta(filho, dona), lin(eu, filho, 'node')], () => V.processoDaSessao({})), null, 'filho torto');
  // torta a linha da própria dona, que é o 1º claude
  assert.equal(comTabelaFalsa([lin(1, 0, 'launchd'), torta(dona, 1), lin(eu, dona, 'node')], () => V.processoDaSessao({})), null, 'dona torta');
  // torta a linha do próprio processo
  assert.equal(comTabelaFalsa([lin(1, 0, 'launchd'), lin(dona, 1, 'claude'), torta(eu, dona)], () => V.processoDaSessao({})), null, 'o próprio processo torto');
  // torta ACIMA do 1º claude achado: não atrapalha
  assert.deepEqual(comTabelaFalsa([torta(1, 0), lin(dona, 1, 'launchd'), torta(4999, dona), lin(filho, 4999, 'claude'), lin(eu, filho, 'node')], () => V.processoDaSessao({}))?.pid, filho, 'torta acima da dona não atrapalha');
  // CLAUDE_PID herdado não destrava a cadeia torta
  assert.equal(comTabelaFalsa([lin(1, 0, 'launchd'), lin(dona, 1, 'claude'), torta(filho, dona), lin(eu, filho, 'node')], () => V.processoDaSessao({ CLAUDE_PID: String(dona) })), null, 'CLAUDE_PID não vale com ancestral torto');
});

test('ancestral-ilegivel-nao-e-pulado (situacaoDaVaga): com o filho torto a situação é ilegivel e não pode trabalhar; com a linha boa é cópia', async () => {
  await caso(async (a) => {
    const eu = process.pid;
    const dona = 5001;
    const filho = 5002;
    const R = new Sessao(a, 'claude-r1');
    registroDireto(a);
    const { token } = reservar(a, { regente: regenteDe(a, R) });
    const inicioDona = LS.replace(/\s+/g, ' ');
    assert.equal(V.criarExclusivo(V.arqPosse(a.estado, 'vaga-a', token), { token, id: 'dona0001', sessao: 'dona0001-aaaa', pid: dona, inicio: inicioDona }), true);
    const env = { GABARITO_ESTADO_DIR: a.estado, GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: token };
    const boa = [lin(1, 0, 'launchd'), lin(dona, 1, 'claude'), lin(filho, dona, 'claude-r1'), lin(eu, filho, 'node')];
    assert.equal(comTabelaFalsa(boa, () => V.situacaoDaVaga({ env })), 'copia');
    assert.equal(comTabelaFalsa(boa, () => V.podeTrabalhar(env)), false);
    const torto = [lin(1, 0, 'launchd'), lin(dona, 1, 'claude'), torta(filho, dona), lin(eu, filho, 'node')];
    assert.equal(comTabelaFalsa(torto, () => V.situacaoDaVaga({ env })), 'ilegivel', 'a cópia nunca vira dona');
    assert.equal(comTabelaFalsa(torto, () => V.podeTrabalhar(env)), false);
  });
});

test('tabela-cortada-nao-prova-morte: ps com rc 0 sem o próprio processo (saída cortada) é tabela ilegível, e ninguém é dado como morto', () => {
  const cortada = [lin(1, 0, 'launchd'), lin(5001, 1, 'claude')];
  assert.equal(comTabelaFalsa(cortada, () => V.tabelaDeProcessos()), null);
  assert.equal(comTabelaFalsa(cortada, () => V.processoMorto({ pid: 4242, inicio: 'x' })), false, 'o pid some de uma tabela cortada: continua vivo para quem decide');
  assert.deepEqual(comTabelaFalsa(cortada, () => V.lerProcesso(4242)), { estado: 'ilegivel' });
  assert.equal(comTabelaFalsa(cortada, () => V.inicioDoProcesso(5001)), null);
  // inteira (traz o próprio processo): o pid ausente é morto de verdade
  const inteira = [...cortada, lin(process.pid, 5001, 'node')];
  assert.notEqual(comTabelaFalsa(inteira, () => V.tabelaDeProcessos()), null);
  assert.equal(comTabelaFalsa(inteira, () => V.processoMorto({ pid: 4242, inicio: 'x' })), true);
});

test('so-listarSessoes-filtra-por-id (fechar): a sessão sem id, de mesmo nome e cwd, não conta como da abertura: fechar para só a que tem id', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    registroDireto(a);
    reservar(a, { regente: regenteDe(a, R), ids: [] });
    const d1 = dorminhoco(a);
    const d2 = dorminhoco(a);
    semear(a, [
      { id: 'eeee5555', sessionId: 'eeee5555-x', name: 'GM-99 validação', cwd: a.clone, pid: d1.pid, startedAt: 1 },
      { sessionId: 'terminal-sem-id', name: 'GM-99 validação', cwd: a.clone, pid: d2.pid, startedAt: 1 },
    ]);
    assert.equal(sessoesFalsas(a)[1].id, undefined);
    const ok = await fecharVaga(a, R);
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.deepEqual(stopCalls(a).map((x) => x.argv), [['stop', 'eeee5555']], 'nunca `claude stop undefined`');
  });
});

test('so-listarSessoes-filtra-por-id (recuperar): a sessão viva sem id, de mesmo nome e cwd, não segura a recuperação da abertura vencida', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    registroDireto(a);
    reservar(a, { regente: regenteDe(a, R), prazoEm: -1000 });
    const d = dorminhoco(a);
    semear(a, [{ sessionId: 'terminal-sem-id', name: 'GM-99 validação', cwd: a.clone, pid: d.pid, startedAt: 1 }]);
    const ok = await cmdSessao(a, R, 'recuperar');
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.deepEqual(vigente(a).reserva, { livre: true });
  });
});

// ── GM-33 T26 (REQ-SES-2, REQ-SES-3): ver a sessão, nome previsível, nome da vaga em failed ─────────────────────────────────────────────
// O `osascript` nunca roda: o runner o registra em `osascript.jsonl` e responde por `cfg` (ver `modoRunner`). MA-1 não foi feita: nenhum teste abre aba ou janela.

const UUID_ITERM = '5A3C9E2B-1D4F-4B6A-9C8E-7F0A1B2C3D4E';
const ITERM = { TERM_PROGRAM: 'iTerm.app', ITERM_SESSION_ID: `w0t1p0:${UUID_ITERM}` };
const mostrarVaga = (a, R, { env, cfg, apelido = 'vaga-a', flags } = {}) => R.exec(a.env(env), { op: 'sessao', c: a.c, pos: ['mostrar', apelido], flags, cfg });
const osascripts = (a) => lerLinhas(join(a.fake, 'osascript.jsonl'));
const lv = await import(urlDe(join(GATES, 'scripts/loop-vaga.mjs')));

async function vagaAberta(a, R, opcoes) {
  await registrarVaga(a, R);
  const aberta = await abrirVaga(a, R, opcoes);
  assert.equal(aberta.ok, true, JSON.stringify(aberta));
  return aberta;
}

test('mostrar-iterm-abre-a-aba: iTerm com a janela da regente ⇒ 1 chamada ao osascript, mirada no UUID, com claude attach do id da vaga; nada é gravado e a sessão segue viva', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const aberta = await vagaAberta(a, R);
    const antesEventos = eventos(a).length;
    const reservaAntes = JSON.stringify(vigente(a));
    const r = await mostrarVaga(a, R, { env: ITERM });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual([r.apelido, r.nome, r.id, r.aba, r.comando], ['vaga-a', 'GM-99 validação', aberta.id, true, `claude attach ${aberta.id}`]);
    assert.equal(r.aviso, undefined);
    assert.equal(osascripts(a).length, 1);
    const script = osascripts(a)[0].args.join('\n');
    assert.ok(script.includes(UUID_ITERM) && script.includes(`claude attach ${aberta.id}`));
    assert.equal(eventos(a).length, antesEventos, 'mostrar não grava evento');
    assert.equal(JSON.stringify(vigente(a)), reservaAntes, 'nem muda a reserva: o estado nunca depende da aba');
    assert.equal(stopCalls(a).length, 0, 'fechar a aba (ou abri-la) não encerra a sessão');
    assert.notEqual(sessoesFalsas(a).find((s) => s.id === aberta.id).parada, true);
    assert.deepEqual(todasAsChamadas(a).map(tipoDaChamada).filter((t) => t !== 'agents'), ['bg'], 'o claude só foi chamado para listar (e abrir a vaga antes)');
  });
});

test('mostrar-sem-medicao-imprime: Terminal.app, VS Code, Cursor e terminal desconhecido imprimem o comando e dizem que não deu para mirar a janela; 0 osascript', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const aberta = await vagaAberta(a, R);
    for (const env of [{ TERM_PROGRAM: 'Apple_Terminal' }, { TERM_PROGRAM: 'vscode' }, { TERM_PROGRAM: 'vscode', CURSOR_TRACE_ID: 'x' }, {}]) {
      const r = await mostrarVaga(a, R, { env });
      assert.deepEqual([r.ok, r.aba, r.comando], [true, false, `claude attach ${aberta.id}`], JSON.stringify(env));
      assert.match(r.aviso, /não deu para mirar a janela/);
    }
    assert.equal(osascripts(a).length, 0);
  });
});

test('mostrar-regente-em-bg-imprime: a regente com `id` em claude agents (sessão --bg) imprime, mesmo com ITERM_SESSION_ID herdado; a de terminal (sem id) abre a aba', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const aberta = await vagaAberta(a, R);
    const d = dorminhoco(a);
    semear(a, [{ id: 'rrrr9999', sessionId: 'regente-1', name: 'regencia orquestrador', cwd: a.regRaiz, pid: d.pid, startedAt: 1 }]);
    const bg = await mostrarVaga(a, R, { env: ITERM });
    assert.deepEqual([bg.ok, bg.aba, bg.comando], [true, false, `claude attach ${aberta.id}`], JSON.stringify(bg));
    assert.equal(osascripts(a).length, 0);
    // a mesma sessão, agora de terminal: sem `id` na lista
    writeFileSync(join(a.fake, 'sessoes.json'), JSON.stringify([...sessoesFalsas(a).filter((s) => s.sessionId !== 'regente-1'), { sessionId: 'regente-1', name: 'regencia orquestrador', cwd: a.regRaiz, pid: d.pid, startedAt: 1 }]));
    const term = await mostrarVaga(a, R, { env: ITERM });
    assert.equal(term.aba, true, JSON.stringify(term));
    assert.equal(osascripts(a).length, 1);
  });
});

test('mostrar-janela-nao-achada-imprime: osascript sem achar a janela, com rc de erro ou sem responder no prazo ⇒ comando impresso e 1 tentativa por pedido (prazo vencido não repete)', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const aberta = await vagaAberta(a, R);
    for (const [cfg, esperado] of [[{ osascript: { rc: 0, stdout: 'janela_nao_achada\n', stderr: '' } }, 1], [{ osascript: { rc: 1, stdout: '', stderr: 'x' } }, 2], [{ osascriptPendura: true, prazoAba: 80 }, 3]]) {
      const r = await mostrarVaga(a, R, { env: ITERM, cfg });
      assert.deepEqual([r.ok, r.aba, r.comando], [true, false, `claude attach ${aberta.id}`], JSON.stringify(cfg));
      assert.match(r.aviso, /não deu para mirar a janela/);
      assert.equal(osascripts(a).length, esperado, '1 tentativa por pedido');
    }
    await new Promise((ok) => setTimeout(ok, 200));
    assert.equal(osascripts(a).length, 3, 'o prazo vencido não repete depois');
    assert.equal(osascripts(a)[2].timeoutMs, 80, 'o prazo vai ao processo');
  });
});

test('mostrar-fora-do-registro-nao-e-minha: sessão da mesma entrega fora do registro aparece marcada, só com o comando; outra entrega não aparece; nenhuma recebe ordem nem aba', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const aberta = await vagaAberta(a, R);
    const d = dorminhoco(a);
    semear(a, [
      { id: 'fora1111', sessionId: 'fora1111-x', name: 'GM-99 outra coisa', cwd: '/outro/lugar', pid: d.pid, startedAt: 1 },
      { id: 'fora2222', sessionId: 'fora2222-x', name: 'GM-77 de outra entrega', cwd: '/outro/lugar', pid: d.pid, startedAt: 1 },
    ]);
    const r = await mostrarVaga(a, R, { env: ITERM });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.fora_do_registro, [{ id: 'fora1111', nome: 'GM-99 outra coisa', nao_e_minha: true, comando: 'claude attach fora1111' }]);
    assert.equal(r.id, aberta.id, 'a aba é da sessão do registro');
    assert.equal(osascripts(a).length, 1);
    assert.ok(!osascripts(a)[0].args.join('\n').includes('fora1111'), 'a de fora não ganha aba');
    assert.equal(stopCalls(a).length, 0, 'sessão de fora nunca recebe ordem');
    assert.deepEqual(todasAsChamadas(a).map(tipoDaChamada).filter((t) => t !== 'agents'), ['bg']);
  });
});

test('mostrar-recusas: vaga livre, vaga sem sessão achada, flag e sessão de vaga sem posse; 0 osascript', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    assert.equal((await mostrarVaga(a, R, { env: ITERM })).erro, 'vaga_livre');
    const { token } = reservar(a, { regente: regenteDe(a, R), ids: [] });
    assert.equal((await mostrarVaga(a, R, { env: ITERM })).erro, 'sem_sessao');
    const flag = await mostrarVaga(a, R, { env: ITERM, flags: { entrega: 'GM-99' } });
    assert.deepEqual([flag.erro, flag.rc], ['uso', 2]);
    const dentro = await mostrarVaga(a, R, { env: { ...ITERM, ...comToken(token) } });
    assert.equal(dentro.erro, 'sessao_sem_posse', JSON.stringify(dentro));
    assert.equal((await mostrarVaga(a, R, { env: ITERM, apelido: 'Nao Existe' })).erro, 'uso');
    assert.equal(osascripts(a).length, 0);
  });
});

test('mostrar-sessao-parada-nao-abre-aba: a sessão da vaga parada (sem pid) devolve o comando e o estado parada; 0 osascript', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const aberta = await vagaAberta(a, R);
    writeFileSync(join(a.fake, 'sessoes.json'), JSON.stringify(sessoesFalsas(a).map((s) => (s.id === aberta.id ? { ...s, parada: true } : s))));
    const r = await mostrarVaga(a, R, { env: ITERM });
    assert.deepEqual([r.ok, r.estado, r.aba, r.comando], [true, 'parada', false, `claude attach ${aberta.id}`], JSON.stringify(r));
    assert.match(r.aviso, /parada/);
    assert.equal(osascripts(a).length, 0);
  });
});

test('parar-usa-o-id-nunca-o-nome:2 sessões com o mesmo nome (a do registro e uma de fora, viva) ⇒ fechar para só a do registro, pelo id', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const aberta = await vagaAberta(a, R);
    const d = dorminhoco(a);
    semear(a, [{ id: 'gemea111', sessionId: 'gemea111-x', name: 'GM-99 validação', cwd: '/outro/lugar', pid: d.pid, startedAt: 1 }]);
    const f = await fecharVaga(a, R);
    assert.equal(f.ok, true, JSON.stringify(f));
    assert.deepEqual(stopCalls(a).map((s) => s.argv), [['stop', aberta.id]], 'pelo id, nunca pelo nome');
    assert.notEqual(sessoesFalsas(a).find((s) => s.id === 'gemea111').parada, true, 'a de mesmo nome fica');
  });
});

test('nome-igual-nas-4-superficies: o --name do claude, a lista claude agents, o evento vaga.aberta e o que mostrar e vaga listar devolvem são o mesmo nome', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const aberta = await vagaAberta(a, R, { assunto: 'validação por rodadas' });
    const nome = 'GM-99 validação por rodadas';
    assert.equal(aberta.nome, nome);
    const argv = bgCalls(a)[0].argv;
    assert.equal(argv[argv.indexOf('--name') + 1], nome, 'o --name do claude');
    assert.equal(sessoesFalsas(a).find((s) => s.id === aberta.id).name, nome, 'a lista claude agents');
    assert.deepEqual(eventos(a).filter((e) => e.tipo === 'vaga.aberta').map((e) => e.dados.nome), [nome], 'o diário');
    assert.equal((await mostrarVaga(a, R, { env: {} })).nome, nome, 'mostrar');
    const listada = await R.exec(a.env(), { op: 'vaga', c: a.c, pos: ['listar'], flags: {} });
    assert.deepEqual(listada.vagas.map((v) => v.nome), [nome], 'vaga listar');
  });
});

test('vaga-reaproveitada-abre-outra: entrega nova na mesma vaga ⇒ outra sessão (id e nome novos), a antiga não é renomeada e nenhuma sessão viva de outro nome no mesmo cwd é parada', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    const primeira = await vagaAberta(a, R);
    assert.equal((await fecharVaga(a, R)).ok, true);
    const paradasDaPrimeira = stopCalls(a).length;
    const d = dorminhoco(a);
    semear(a, [{ id: 'vizi1111', sessionId: 'vizi1111-x', name: 'GM-50 vizinha', cwd: a.clone, pid: d.pid, startedAt: 1 }]);
    const segunda = await abrirVaga(a, R, { entrega: 'GM-98', assunto: 'nova' });
    assert.equal(segunda.ok, true, JSON.stringify(segunda));
    assert.notEqual(segunda.id, primeira.id, 'outra sessão, não a antiga');
    assert.equal(segunda.nome, 'GM-98 nova');
    const todas = sessoesFalsas(a);
    assert.equal(todas.find((s) => s.id === primeira.id).name, 'GM-99 validação', 'a antiga não é renomeada');
    assert.equal(todas.find((s) => s.id === segunda.id).name, 'GM-98 nova');
    assert.equal(bgCalls(a).length, 2, 'uma abertura por entrega');
    assert.equal(stopCalls(a).length, paradasDaPrimeira, 'a vizinha de outro nome no mesmo cwd não é parada');
    assert.deepEqual(eventos(a).filter((e) => e.tipo === 'vaga.aberta').map((e) => [e.dados.entrega, e.dados.nome, e.dados.id]), [['GM-99', 'GM-99 validação', primeira.id], ['GM-98', 'GM-98 nova', segunda.id]]);
    assert.deepEqual(vigente(a).reserva.ids, [segunda.id], 'a reserva guarda só o id da sessão nova');
  });
});

test('abrir-vaga-em-failed-e-vaga-ocupada: a sessão da própria vaga (nome e cwd dela) em failed, com a reserva ocupada ainda sem o id dela, sai vaga_ocupada, no prazo e vencida; sessão de fora segue nome_em_uso', async () => {
  for (const vencida of [false, true]) {
    await caso(async (a) => {
      const R = new Sessao(a, 'claude-r1');
      await registrarVaga(a, R);
      const anterior = reservaAvulsa(a, R);
      if (vencida) anterior.reserva.prazo = Date.now() - 1000;
      semear(a, [falhada(a, 'fail1111')]);
      const r = await abrirVaga(a, R, { cfg: { trocar: { quando: 'agents', apelido: 'vaga-a', reserva: anterior.reserva } } });
      assert.equal(r.erro, 'vaga_ocupada', `vencida=${vencida} ${JSON.stringify(r)}`);
      assert.equal(bgCalls(a).length, 0);
      assert.equal(vigente(a).reserva.token, anterior.token, 'a reserva intacta');
      assert.equal(vigente(a).reserva.tentativas, 1);
    });
  }
  // a mesma lista com o failed em OUTRO cwd é sessão de fora: nome_em_uso, como antes
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const anterior = reservaAvulsa(a, R);
    anterior.reserva.prazo = Date.now() - 1000;
    semear(a, [{ ...falhada(a, 'fail2222'), cwd: '/outro/lugar' }]);
    const r = await abrirVaga(a, R, { cfg: { trocar: { quando: 'agents', apelido: 'vaga-a', reserva: anterior.reserva } } });
    assert.equal(r.erro, 'nome_em_uso', JSON.stringify(r));
    assert.equal(bgCalls(a).length, 0);
  });
});

test('nome-com-dado-pessoal-recusa: e-mail, token e nome de pessoa da config no assunto recusam antes de qualquer --bg e de qualquer reserva; assunto limpo passa', async () => {
  await caso(async (a) => {
    const R = new Sessao(a, 'claude-r1');
    await registrarVaga(a, R);
    const casos = [
      ['falar com ana@ex.com', 'dado_pessoal_no_assunto', undefined], ['x@y.com.br', 'dado_pessoal_no_assunto', undefined],
      ['ghp_abcdefghijklmnopqrstuv', 'segredo_no_assunto', undefined], ['abcdefghijklmnopqrstuvwx1', 'segredo_no_assunto', undefined],
      ['revisar com gabriel', 'dado_pessoal_no_assunto', ['Gabriel Nascimento']], ['NASCIMENTO fez', 'dado_pessoal_no_assunto', ['Gabriel Nascimento']], ['revisão do João', 'dado_pessoal_no_assunto', ['Joao Silva']],
    ];
    for (const [assunto, erro, pessoas] of casos) {
      const r = await abrirVaga(a, R, { assunto, cfg: { pessoas } });
      assert.equal(r.erro, erro, `${assunto} ${JSON.stringify(r)}`);
      assert.equal(bgCalls(a).length, 0, assunto);
      assert.equal(vigente(a), null, `${assunto}: sem reserva`);
    }
    assert.equal((await abrirVaga(a, R, { assunto: 'validação', cfg: { pessoas: ['Gabriel Nascimento'] } })).ok, true, 'o assunto limpo passa com a lista de pessoas');
  });
});

test('nome-previsivel: regente `<guarda-chuva> orquestrador` e subagent `<entrega> <task> <papel>[ r<n>]` (r2 na 2ª rodada), até 40 caracteres, sem dado pessoal', () => {
  class Falha extends Error { constructor(erro, mensagem) { super(mensagem); this.erro = erro; } }
  const lanca = (fn) => { try { fn(); return null; } catch (e) { return e.erro; } };
  assert.equal(lv.nomeDaRegente(Falha, 'regencia'), 'regencia orquestrador');
  assert.equal(lv.nomeDoSubagent(Falha, 'GM-33', 'T26', 'implementador'), 'GM-33 T26 implementador');
  assert.equal(lv.nomeDoSubagent(Falha, 'GM-33', 'T26', 'revisor', 1), 'GM-33 T26 revisor', 'a 1ª rodada não leva sufixo');
  assert.equal(lv.nomeDoSubagent(Falha, 'GM-33', 'T26', 'revisor', 2), 'GM-33 T26 revisor r2');
  assert.equal(lv.nomeDoSubagent(Falha, 'GM-33', 'T26', 'revisor', 3), 'GM-33 T26 revisor r3');
  assert.equal(lanca(() => lv.nomeDaRegente(Falha, 'x'.repeat(40))), 'nome_longo');
  assert.equal(lanca(() => lv.nomeDoSubagent(Falha, 'GM-33', 'T26', 'implementador-muito-longo-mesmo', 2)), 'nome_longo');
  assert.equal(lanca(() => lv.nomeDoSubagent(Falha, 'gm33', 'T26', 'revisor')), 'uso');
  assert.equal(lanca(() => lv.nomeDoSubagent(Falha, 'GM-33', 'T26', 'revisor', 0)), 'uso');
  assert.equal(lanca(() => lv.nomeDoSubagent(Falha, 'GM-33', 'T26', 'a@b.co')), 'uso');
  assert.equal(lanca(() => lv.nomeDaRegente(Falha, 'ana@ex.com')), 'uso');
  assert.equal(lanca(() => lv.nomeDaRegente(Falha, 'ghp_abcdefghijklmnopqrstuv')), 'uso');
  assert.equal(lv.nomeDaSessao(Falha, 'GM-33', 'validação por rodadas'), 'GM-33 validação por rodadas');
});
