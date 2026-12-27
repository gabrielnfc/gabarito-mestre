// GM-27 T8 (REQ-DNO-1, REQ-DNO-2): `iniciar` exige a sessão e grava a dona na `task.iniciada`, pelo comando real.
// GM-27 T33 (REQ-DNO-1, REQ-DNO-2): `assumir` e as recusas da dona, com processos reais de nome `claude-*`, `claude` falso e `ps` filtrado (só os processos do teste contam como `claude`).
// Sessão real nunca: a "sessão claude" é um processo node de nome `claude-*` (link para o node) que roda o CLI como filho.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { AQUI, SCRIPT, ambiente, bytesDoDiario, g, novoTmp, planoDe, semEfeito } from './_loop-cli-helpers.mjs';
import { gitDoPath } from './_git-do-path.mjs';
import * as diario from '../dist/diario.js';
import * as V from '../dist/vaga.js';
import { donaDaTask } from '../dist/loop.js';
import * as dono from '../scripts/loop-dono.mjs';
import { rodarProcesso } from '../scripts/loop-vaga.mjs';
import { liberarTeto } from '../scripts/loop.mjs';

const hashDaConta = (pasta) => createHash('sha256').update(realpathSync(pasta)).digest('hex').slice(0, 12);

/** O CLI roda como filho de um processo `claude-t8`: a dona é esse processo, com o início lido por `ps` como a regra lê. */
function rodarComoClaude(amb, args, extra = {}) {
  const bin = join(amb.tmpSistema, 'bin-claude');
  mkdirSync(bin, { recursive: true });
  const link = join(bin, 'claude-t8');
  if (!existsSync(link)) symlinkSync(process.execPath, link);
  const embrulho = join(amb.tmpSistema, 'embrulho.mjs');
  writeFileSync(embrulho, `
import { spawnSync, execFileSync } from 'node:child_process';
const [script, ...args] = process.argv.slice(2);
const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: process.env });
const inicio = execFileSync('ps', ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8', env: { PATH: process.env.PATH, LC_ALL: 'C', TZ: 'UTC' } }).trim().replace(/\\s+/g, ' ');
process.stdout.write(JSON.stringify({ pid: process.pid, inicio, rc: r.status, out: r.stdout }));
`);
  const r = spawnSync(link, [embrulho, SCRIPT, ...args], { cwd: amb.dir, encoding: 'utf8', env: { ...amb.env, ...extra } });
  const x = JSON.parse(r.stdout);
  let j = null;
  try { j = JSON.parse(x.out.trim()); } catch { /* fica null */ }
  return { rc: x.rc, j, pid: x.pid, inicio: x.inicio };
}

/** Roda o `iniciar` numa cópia dos scripts cujo `loop-dono.mjs` troca `avisosDoIniciar` pelo texto dado: o `loop.mjs` o junta sem ser tocado. */
function iniciarComAvisosDoIniciar(novaFuncao) {
  const copia = novoTmp('gates-copia-');
  const gates = join(AQUI, '..');
  cpSync(join(gates, 'scripts'), join(copia, 'scripts'), { recursive: true });
  for (const d of ['dist', 'lib']) symlinkSync(join(gates, d), join(copia, d));
  cpSync(join(gates, 'package.json'), join(copia, 'package.json'));
  const arq = join(copia, 'scripts', 'loop-dono.mjs');
  const texto = readFileSync(arq, 'utf8');
  const original = 'export function avisosDoIniciar(_c, _task, _papel) { return []; }';
  assert.ok(texto.includes(original), 'o ponto de aviso mudou de forma');
  writeFileSync(arq, texto.replace(original, novaFuncao));
  const amb = ambiente();
  amb.cli(['abrir', 'T1']);
  return spawnSync(process.execPath, [join(copia, 'scripts', 'loop.mjs'), 'iniciar', 'T1', 'implementador'], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
}

describe('iniciar grava a dona (T8)', () => {
  test('iniciar-grava-a-dona: sessao, pid, inicio e config pelo comando real; o evento segue na sessão loop', () => {
    const amb = ambiente();
    const conta = novoTmp('conta-');
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const r = rodarComoClaude(amb, ['iniciar', 'T1', 'implementador'], { CLAUDE_CODE_SESSION_ID: 'SDONA', CLAUDE_CONFIG_DIR: conta });
    assert.equal(r.rc, 0, JSON.stringify(r.j));
    const e = amb.eventos().find((x) => x.tipo === 'task.iniciada');
    assert.deepEqual(e.dados.dono, { sessao: 'SDONA', pid: r.pid, inicio: r.inicio, config: hashDaConta(conta) });
    assert.equal(e.sessao, 'loop', 'a autoria não muda: a dona vai no campo dono');
    assert.deepEqual(Object.keys(e.dados).sort(), ['dono', 'modelo', 'papel', 'task']);
  });

  test('iniciar-grava-a-dona: --sessao vale como a dona e vence a variável', () => {
    const amb = ambiente();
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const r = amb.cli(['iniciar', 'T1', 'implementador', '--sessao', 'SFLAG'], { extra: { CLAUDE_CODE_SESSION_ID: 'SAMBIENTE' } });
    assert.equal(r.rc, 0, r.out + r.err);
    const e = amb.eventos().find((x) => x.tipo === 'task.iniciada');
    assert.equal(e.dados.dono.sessao, 'SFLAG');
  });

  test('iniciar-grava-a-dona: os 3 papéis gravam a dona', () => {
    const amb = ambiente();
    for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
    amb.commitNaWt('T1', 'src/t1.txt');
    for (const a of [['concluir', 'T1'], ['iniciar', 'T1', 'revisor']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
    // o ciclo reprovado: o achado MAJOR abre a pendência de aprendizado, que `fechar` encerra antes da correção
    mkdirSync(join(amb.wt('T1'), '.tmp-gabarito'), { recursive: true });
    writeFileSync(join(amb.wt('T1'), '.tmp-gabarito', 'review-r1.md'), '- MAJOR a.txt:1 achado\n');
    assert.equal(amb.cli(['veredito', 'T1', 'REPROVADO', '1', '0', '1']).rc, 0);
    amb.fechar();
    const c = amb.cli(['iniciar', 'T1', 'correcao']);
    assert.equal(c.rc, 0, c.out + c.err);
    const iniciadas = amb.eventos().filter((x) => x.tipo === 'task.iniciada');
    assert.deepEqual(iniciadas.map((x) => x.dados.papel), ['implementador', 'revisor', 'correcao']);
    for (const x of iniciadas) assert.equal(x.dados.dono.sessao, 'S1', x.dados.papel);
  });

  test('iniciar-sem-sessao-recusa: rc 1, sessao_ausente, nada gravado (sem flag e sem variável)', () => {
    const amb = ambiente();
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const antes = amb.eventos().length;
    const wts = readdirSync(join(amb.dir, '.harness', 'worktrees')).join(',');
    for (const papel of ['implementador', 'revisor', 'correcao']) {
      const r = amb.cli(['iniciar', 'T1', papel], { extra: { CLAUDE_CODE_SESSION_ID: undefined } });
      assert.equal(r.rc, 1, `${papel}: ${r.out}`);
      assert.equal(r.j.erro, 'sessao_ausente', papel);
    }
    assert.equal(amb.eventos().length, antes);
    assert.equal(readdirSync(join(amb.dir, '.harness', 'worktrees')).join(','), wts);
    // variável inválida (fora do formato de sessão) também não vale como sessão
    const torta = amb.cli(['iniciar', 'T1', 'implementador'], { extra: { CLAUDE_CODE_SESSION_ID: 'a b/c' } });
    assert.equal(torta.j.erro, 'sessao_ausente');
    assert.equal(amb.eventos().length, antes);
  });

  test('processo-ilegivel-grava-nulos: o ps que falha grava pid e inicio nulos juntos, e a dona segue gravada', () => {
    const amb = ambiente();
    const falso = novoTmp('ps-falso-');
    writeFileSync(join(falso, 'ps'), '#!/bin/sh\nexit 2\n', { mode: 0o755 });
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const r = amb.cli(['iniciar', 'T1', 'implementador'], { extra: { PATH: `${falso}:${amb.env.PATH}`, CLAUDE_CODE_SESSION_ID: 'SDONA' } });
    assert.equal(r.rc, 0, r.out + r.err);
    const { dono } = amb.eventos().find((x) => x.tipo === 'task.iniciada').dados;
    assert.equal(dono.pid, null);
    assert.equal(dono.inicio, null);
    assert.equal(dono.sessao, 'SDONA');
    assert.match(dono.config, /^[0-9a-f]{12}$/);
  });

  test('dono-sem-caminho-de-conta: o diário não traz o caminho da pasta de config nem o do clone, só o hash', () => {
    const amb = ambiente();
    const conta = novoTmp('conta-secreta-');
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const r = amb.cli(['iniciar', 'T1', 'implementador'], { extra: { CLAUDE_CONFIG_DIR: conta } });
    assert.equal(r.rc, 0, r.out + r.err);
    const bruto = readdirSync(amb.entregas).filter((n) => n.startsWith('events.')).map((n) => readFileSync(join(amb.entregas, n), 'utf8')).join('\n');
    assert.ok(!bruto.includes(conta), 'o caminho da conta está no diário');
    assert.ok(!bruto.includes(realpathSync(conta)), 'o caminho real da conta está no diário');
    assert.ok(!r.out.includes(conta), 'o caminho da conta está na saída');
    const { dono } = amb.eventos().find((x) => x.tipo === 'task.iniciada').dados;
    assert.equal(dono.config, hashDaConta(conta));
    // outra pasta de config, outro hash
    const outra = novoTmp('conta-outra-');
    const amb2 = ambiente();
    amb2.cli(['abrir', 'T1']);
    amb2.cli(['iniciar', 'T1', 'implementador'], { extra: { CLAUDE_CONFIG_DIR: outra } });
    assert.notEqual(amb2.eventos().find((x) => x.tipo === 'task.iniciada').dados.dono.config, dono.config);
  });

  test('dono-config-pelo-caminho-real: a pasta de config dada por link tem o mesmo hash da pasta real', () => {
    const amb = ambiente();
    const real = novoTmp('conta-real-');
    const link = join(novoTmp('conta-link-'), 'conta');
    symlinkSync(real, link);
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const r = amb.cli(['iniciar', 'T1', 'implementador'], { extra: { CLAUDE_CONFIG_DIR: link } });
    assert.equal(r.rc, 0, r.out + r.err);
    const { dono } = amb.eventos().find((x) => x.tipo === 'task.iniciada').dados;
    assert.equal(dono.config, hashDaConta(real));
    assert.notEqual(dono.config, createHash('sha256').update(link).digest('hex').slice(0, 12), 'o hash do link é outro: o do caminho real é que vale');
  });

  test('publicada-nao-muda: com a sessão só no ambiente, o iniciar recusa a entrega publicada como sem ela, e o evento segue em loop', () => {
    const PR = ['fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', branch: 'enabler/GM-10-loop' } }];
    for (const sessao of ['S1', undefined]) {
      const amb = ambiente();
      assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
      writeFileSync(join(amb.entregas, 'plano.json'), JSON.stringify(planoDe([])));
      amb.semear([PR]);
      const antes = amb.eventos().length;
      const r = amb.cli(['iniciar', 'T1', 'implementador'], { extra: { CLAUDE_CODE_SESSION_ID: sessao } });
      assert.equal(r.j?.erro, 'entrega_publicada', `${sessao}: ${r.out}`);
      assert.equal(amb.eventos().length, antes);
    }
    // e quando não é publicada, a sessão do ambiente não muda a autoria
    const amb = ambiente();
    amb.cli(['abrir', 'T1']);
    assert.equal(amb.cli(['iniciar', 'T1', 'implementador']).rc, 0);
    assert.equal(amb.eventos().find((x) => x.tipo === 'task.iniciada').sessao, 'loop');
  });

  test('proxima-igual-com-dono-gravado: a task em voo com dono dá a mesma resposta do `proxima` que a sem dono (T8 não muda o núcleo)', () => {
    const ambA = ambiente();
    ambA.cli(['abrir', 'T1']);
    assert.equal(ambA.cli(['iniciar', 'T1', 'implementador']).rc, 0);
    const comDono = ambA.cli(['proxima']);
    assert.ok(ambA.eventos().find((x) => x.tipo === 'task.iniciada').dados.dono);
    // o mesmo estado, com o evento da 2.7.2 (sem dono)
    const ambB = ambiente();
    ambB.cli(['abrir', 'T1']);
    const evA = ambA.eventos().find((x) => x.tipo === 'task.iniciada');
    const { dono: _d, ...semDono } = evA.dados;
    ambB.semear([['task.iniciada', semDono]]);
    const semDonoR = ambB.cli(['proxima']);
    assert.equal(comDono.rc, semDonoR.rc);
    assert.deepEqual(comDono.j, semDonoR.j);
  });

  test('iniciar-leva-o-aviso-do-ponto: o que avisosDoIniciar devolver entra no aviso do iniciar (e vazio não deixa aviso nenhum)', () => {
    const amb = ambiente();
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const limpo = amb.cli(['iniciar', 'T1', 'implementador']);
    assert.equal(limpo.rc, 0, limpo.out + limpo.err);
    assert.equal(limpo.j.aviso, undefined, 'o ponto de aviso vazio não deixa aviso');
    const r = iniciarComAvisosDoIniciar("export function avisosDoIniciar(_c, task, papel) { return [`aviso do ponto ${task} ${papel}`]; }");
    const j = JSON.parse(r.stdout.trim());
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(j.aviso?.includes('aviso do ponto T1 implementador'), JSON.stringify(j));
  });

  test('iniciar-aviso-que-lanca-nao-vaza: o ponto de aviso que lança não derruba o iniciar nem leva o texto da exceção (caminho) para a saída; entra 1 aviso fixo', () => {
    const segredo = '/Users/alguem/conta-secreta/clone';
    const r = iniciarComAvisosDoIniciar(`export function avisosDoIniciar() { throw new Error('falhou em ${segredo}'); }`);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(!r.stdout.includes(segredo) && !r.stderr.includes(segredo), 'o texto da exceção saiu');
    const j = JSON.parse(r.stdout.trim());
    assert.ok(j.aviso.some((a) => /aviso do iniciar indispon/.test(a)), JSON.stringify(j));
    assert.equal(j.erro, undefined);
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// GM-27 T33 (REQ-DNO-1, REQ-DNO-2): `assumir`, as recusas da dona e o `proxima` com a situação das donas
// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

/** O "claude" falso: lista as sessões de UMA conta (`agents.<k>.json`, `k` = sha256 do CLAUDE_CONFIG_DIR); `modo.<k>` = rc1 | lixo | lento (passa do prazo de 2 s). Registra cada chamada. Nunca abre sessão. */
const CLAUDE_FALSO = `#!${process.execPath}
import { appendFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const dir = process.env.FAKE_AGENTS_DIR;
const k = createHash('sha256').update(process.env.CLAUDE_CONFIG_DIR ?? 'padrao').digest('hex').slice(0, 10);
appendFileSync(dir + '/chamadas.jsonl', JSON.stringify({ argv: process.argv.slice(2), k, cwd: process.cwd() }) + '\\n');
let modo = 'ok';
try { modo = readFileSync(dir + '/modo.' + k, 'utf8').trim(); } catch { /* ok */ }
if (modo === 'rc1') { process.stderr.write('erro\\n'); process.exit(1); }
if (modo === 'lixo') { process.stdout.write('nao e json'); process.exit(0); }
if (modo === 'lento') { setTimeout(() => process.exit(0), 30000); } else {
let lista = '[]';
try { lista = readFileSync(dir + '/agents.' + k + '.json', 'utf8'); } catch { /* vazia */ }
process.stdout.write(lista);
}
`;

/**
 * O `ps` do teste: a mesma tabela do `ps` real, sem os processos `claude` que não são do teste (a máquina de quem roda tem os dela, e outros testes têm os deles).
 * O `ps` do CLI roda com ambiente próprio (só PATH, LC_ALL e TZ): a pasta dos `claude` do teste vai escrita no script, não em variável.
 * Quem é do teste sai do `args` (o executável como foi aberto, com a pasta), não do `comm`: no macOS o `comm` traz o caminho, no Linux só o nome
 * (o `/proc/<pid>/comm`), e filtrar pelo `comm` apagava do `ps` os próprios `claude` do teste no Linux.
 */
const psFiltrado = (permitido) => `#!/bin/sh
REAL=/bin/ps
[ -x "$REAL" ] || REAL=/usr/bin/ps
case " $* " in
  *" -A "*)
    MEUS=" $("$REAL" -A -o pid=,args= | awk -v ok='${permitido}' '{ a=$0; sub(/^ *[0-9]+ +/, "", a); if (index(a, ok) == 1) printf "%s ", $1 }')"
    "$REAL" "$@" | awk -v meus="$MEUS" '{ comm=""; for (i=8;i<=NF;i++) comm = comm (i>8?" ":"") $i; n=split(comm, p, "/"); base=p[n]; if ((base ~ /^claude([ -].*)?$/ || base ~ /^[0-9]+\\.[0-9]+\\.[0-9]+$/) && index(meus, " " $1 " ") == 0) next; print }' ;;
  *) exec "$REAL" "$@" ;;
esac
`;

/** O servidor de um processo `claude-*`: roda `<bin> <script> <args>` como filho, um por linha de pedido, até o teto de vida. */
const SERVIDOR_T33 = `
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
setTimeout(() => process.exit(0), 170000);
const rl = createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
rl.on('line', (l) => {
  const req = JSON.parse(l);
  const p = spawn(req.bin ?? process.execPath, [req.script, ...req.args], { cwd: req.cwd, env: req.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (rc) => process.stdout.write(JSON.stringify({ rid: req.rid, rc, out, err }) + '\\n'));
});
`;

const todosOsPais = [];
after(() => { for (const p of todosOsPais) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* já saiu */ } } });

class Pai {
  constructor(a, nome) {
    this.a = a;
    this.link = join(a.claudes, nome);
    if (!existsSync(this.link)) symlinkSync(process.execPath, this.link);
    const servidor = join(a.base, 'servidor.mjs');
    if (!existsSync(servidor)) writeFileSync(servidor, SERVIDOR_T33);
    this.p = spawn(this.link, [servidor], { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: process.env.PATH } });
    this.pid = this.p.pid;
    this.pendentes = new Map();
    this.n = 0;
    createInterface({ input: this.p.stdout }).on('line', (l) => {
      const r = JSON.parse(l);
      this.pendentes.get(r.rid)?.(r);
      this.pendentes.delete(r.rid);
    });
    todosOsPais.push(this);
  }

  /** O `inicio` como o `ps` o lê (a regra que grava a dona). */
  get inicio() { return V.inicioDoProcesso(this.pid); }

  async rodar(script, args, env, cwd, bin) {
    const rid = ++this.n;
    const r = await new Promise((ok, falha) => {
      const t = setTimeout(() => falha(new Error(`sem resposta: ${args.join(' ').slice(0, 120)}`)), 90000);
      this.pendentes.set(rid, (x) => { clearTimeout(t); ok(x); });
      this.p.stdin.write(`${JSON.stringify({ rid, script, args, env, cwd, bin })}\n`);
    });
    let j = null;
    try { j = JSON.parse(r.out.trim().split('\n').at(-1)); } catch { /* fica null */ }
    return { rc: r.rc, j, out: r.out, err: r.err };
  }

  async matar() {
    const saiu = new Promise((ok) => this.p.on('exit', ok));
    this.p.kill('SIGKILL');
    await saiu;
  }
}

const chaveDaConta = (conta) => createHash('sha256').update(conta).digest('hex').slice(0, 10);

/** Um repositório de entrega, a conta, a pasta de estado das vagas, o `claude` e o `ps` do teste. Sessão real nunca: o primeiro `claude` do PATH é o falso (conferido). */
function montar(opcoes = {}) {
  const amb = ambiente(opcoes);
  const base = novoTmp('gm27-t33-');
  const a = { amb, base, claudes: join(base, 'claudes'), fake: join(base, 'fake'), psdir: join(base, 'psdir'), estado: join(base, 'estado'), conta: join(base, 'conta'), home: join(base, 'home'), clone: join(base, 'clone') };
  for (const d of [a.claudes, a.fake, a.psdir, a.conta, a.home, a.clone]) mkdirSync(d, { recursive: true });
  g(a.clone, 'init', '-q', '-b', 'main');
  writeFileSync(join(a.fake, 'package.json'), '{"type":"module"}');
  writeFileSync(join(a.fake, 'claude'), CLAUDE_FALSO, { mode: 0o755 });
  writeFileSync(join(a.psdir, 'ps'), psFiltrado(a.claudes), { mode: 0o755 });
  a.env = (sessao, extra = {}) => {
    const PATH = `${a.psdir}:${a.fake}:${amb.env.PATH}`;
    const primeiro = PATH.split(':').map((d) => join(d, 'claude')).find((f) => { try { return statSync(f).isFile(); } catch { return false; } });
    assert.equal(primeiro, join(a.fake, 'claude'), 'o primeiro claude do PATH tem de ser o falso: sessão real nunca em teste');
    const env = { ...amb.env, PATH, HOME: a.home, GABARITO_ESTADO_DIR: a.estado, FAKE_AGENTS_DIR: a.fake, CLAUDE_CONFIG_DIR: a.conta, ...extra };
    if (sessao === undefined || sessao === null) delete env.CLAUDE_CODE_SESSION_ID;
    else env.CLAUDE_CODE_SESSION_ID = sessao;
    return env;
  };
  a.pai = (nome) => new Pai(a, nome);
  a.cli = (pai, args, sessao = 'S1', extra = {}, bin) => pai.rodar(SCRIPT, args, a.env(sessao, extra), amb.dir, bin);
  a.agentes = (conta, lista) => writeFileSync(join(a.fake, `agents.${chaveDaConta(conta)}.json`), JSON.stringify(lista));
  a.modo = (conta, modo) => writeFileSync(join(a.fake, `modo.${chaveDaConta(conta)}`), modo);
  a.chamadas = () => { try { return readFileSync(join(a.fake, 'chamadas.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  /** Uma vaga registrada na pasta de estado: a conta dela passa a ser conhecida. */
  a.registrar = (conta, apelido = 'vaga-a') => {
    mkdirSync(conta, { recursive: true });
    V.garantirPasta(a.estado);
    assert.equal(V.criarExclusivo(V.arqRegistro(a.estado, apelido), { apelido, raiz: a.clone, conta, recursos: [], mcp: null, em: Date.now() }), true);
  };
  return a;
}

const ok = (r, rotulo = '') => { assert.equal(r.rc, 0, `${rotulo} ${r.out}${r.err}`); return r.j; };
const SEM_PROCESSO = (sessao, extra = {}) => ({ sessao, pid: null, inicio: null, config: 'a'.repeat(12), ...extra });
/** Só a T1 livre de início e a T2 que depende dela: a task em voo de outra dona deixa o `proxima` sem outra ação livre. */
const DUVIDA_TECNICA = ['anotar', '--tipo', 'duvida', '--texto', 'qual biblioteca de datas?', '--categoria', 'tecnica', '--task', 'T2', '--opcao', 'a', '--opcao', 'b'];
const UMA = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: ['T1'], arquivos: ['src/t2.txt'] }]);
const donoDe = (amb, task = 'T1') => donaDaTask(amb.eventos(), task);
/** A task em voo de A: `abrir` e `iniciar` pelo comando real, com a sessão dela. */
async function iniciarComo(a, pai, sessao, task = 'T1', args = ['implementador']) {
  ok(await a.cli(pai, ['abrir', task], sessao), `abrir ${task}`);
  return ok(await a.cli(pai, ['iniciar', task, ...args], sessao), `iniciar ${task}`);
}
/** O evento sem dona da 2.7.2: a `task.iniciada` semeada sem o campo `dono`. */
function semearSemDono(amb, task = 'T1') { amb.semear([['task.iniciada', { task, papel: 'implementador' }]]); }

describe('o ps do teste (T33)', () => {
  test('ps-do-teste-mostra-os-claude-do-teste: o `claude` aberto da pasta do teste aparece e o de fora some, com o comm de caminho (macOS) ou só de nome (Linux)', async () => {
    const a = montar({ plano: UMA });
    const meu = a.pai('claude-meu');
    const fora = novoTmp('gm27-t33-fora-');
    const link = join(fora, 'claude-alheio');
    symlinkSync(process.execPath, link);
    const alheio = spawn(link, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    todosOsPais.push(alheio);
    await new Promise((r) => setTimeout(r, 300));
    const saida = execFileSync(join(a.psdir, 'ps'), ['-A', '-o', 'pid=,ppid=,lstart=,comm='], { encoding: 'utf8', env: { PATH: process.env.PATH, LC_ALL: 'C', TZ: 'UTC' } });
    const pids = new Set(saida.split('\n').map((l) => Number(l.trim().split(/\s+/)[0])));
    assert.ok(pids.has(meu.pid), `o claude do teste (${meu.pid}) some do ps do teste:\n${saida}`);
    assert.equal(pids.has(alheio.pid), false, `o claude de fora (${alheio.pid}) aparece no ps do teste`);
    assert.ok(pids.has(process.pid), 'o próprio processo do teste aparece');
  });

  test('auxiliar-com-comm-cortado: o auxiliar do claude conta também com o comm de 15 caracteres do Linux (claude-bg-pty-host ⇒ claude-bg-pty-h); o que não é auxiliar segue de fora', () => {
    for (const n of ['claude-bg-spare', 'claude-bg-pty-host', '/x/y/claude-bg-pty-host', 'claude-bg-pty-h', '2.1.352-bg-pty-', '2.1.352-bg-spar', '/x/2.1.352-bg-pty-']) assert.equal(dono.auxiliarDoClaude(n), true, n);
    for (const n of ['claude', 'claude-r1', '2.1.352', 'claude-bg-pty-x', 'claude-bg-ptyho', 'claude-bg-pty-hx', 'claude-bg-pty-', 'claude-xyz-bg-s', '/x/claude-bg-pty-h/claude']) assert.equal(dono.auxiliarDoClaude(n), false, n);
  });

  test('auxiliar-so-o-comeco-do-nome: nome de 15 caracteres que só TERMINA num começo do auxiliar não é auxiliar; só o começo exato (claude-bg-pty-h, claude-bg-spare) é', () => {
    // GM-32 T42 (review ci-linux): `claude-xxbg-pty`, `claude-xbg-spar` e `claude-dbg-pty-` terminam em bg-pty / bg-spar / bg-pty- mas não começam o nome do auxiliar
    for (const n of ['claude-xxbg-pty', 'claude-xbg-spar', 'claude-dbg-pty-', 'claudebg-pty-ho', 'claude-bg-pty-x', 'claudexbg-pty-h', 'xxxxxxx-bg-pty-']) { assert.equal(n.length, 15, n); assert.equal(dono.auxiliarDoClaude(n), false, n); }
    for (const n of ['claude-bg-pty-h', 'claude-bg-spare']) assert.equal(dono.auxiliarDoClaude(n), true, n);
  });

  test('auxiliar-fronteira-de-7-caracteres: o começo do auxiliar com 6 caracteres (2.1.3521-bg-pty) não conta; com 7 (2.1.352-bg-pty-) conta (PEDACO_MINIMO 7)', () => {
    assert.equal('2.1.3521-bg-pty'.length, 15);
    assert.equal(dono.auxiliarDoClaude('2.1.3521-bg-pty'), false, '6 caracteres do auxiliar: abaixo do mínimo');
    assert.equal('2.1.352-bg-pty-'.length, 15);
    assert.equal(dono.auxiliarDoClaude('2.1.352-bg-pty-'), true, '7 caracteres: no mínimo');
    assert.equal(dono.auxiliarDoClaude('2.1.3521-bg-spa'), false);
    assert.equal(dono.auxiliarDoClaude('2.1.352-bg-spar'), true);
  });
});

describe('situação da dona (T33)', () => {
  const T = (linhas) => new Map(linhas.map(([pid, ppid, inicio, comm = 'claude-x']) => [pid, { ppid, inicio, comm }]));
  const I1 = 'Mon Dec 21 01:17:47 2026';
  const I2 = 'Mon Dec 21 02:00:00 2026';

  test('situacao-da-dona-tabela: cada caso da leitura de uma dona (sessão, processo, tabela)', () => {
    const d = (sessao, pid, inicio) => ({ sessao, pid, inicio, config: 'a'.repeat(12) });
    const minha = { pid: 10, inicio: I1 };
    const tab = T([[10, 1, I1], [20, 1, I1], [30, 1, I2]]);
    const casos = [
      ['sem dono no evento', null, 'S1', minha, tab, { situacao: 'sem_dono' }],
      ['gravada sem processo, a mesma conversa', d('S1', null, null), 'S1', minha, tab, { situacao: 'minha', ilegivel: 'pid_nulo' }],
      ['gravada sem processo, outra conversa conta como viva', d('S9', null, null), 'S1', minha, tab, { situacao: 'viva', ilegivel: 'pid_nulo' }],
      ['o mesmo processo e a mesma conversa', d('S1', 10, I1), 'S1', minha, tab, { situacao: 'minha' }],
      ['o mesmo processo em outra conversa (o /clear)', d('S0', 10, I1), 'S1', minha, tab, { situacao: 'minha_de_antes' }],
      ['a mesma conversa, o processo antigo morreu (--resume)', d('S1', 99, I1), 'S1', minha, tab, { situacao: 'minha' }],
      ['a mesma conversa, o processo antigo foi reaproveitado (início outro)', d('S1', 30, I1), 'S1', minha, tab, { situacao: 'minha' }],
      ['outra conversa, o processo não existe', d('S9', 99, I1), 'S1', minha, tab, { situacao: 'morta' }],
      ['outra conversa, o pid existe com outro início (os dois se leem)', d('S9', 30, I1), 'S1', minha, tab, { situacao: 'morta' }],
      ['outra conversa, o processo vive com o mesmo início', d('S9', 20, I1), 'S1', minha, tab, { situacao: 'viva' }],
      ['a mesma conversa em outro processo vivo', d('S1', 20, I1), 'S1', minha, tab, { situacao: 'viva' }],
      ['a mesma conversa e o meu processo não se leu: a dona viva é minha', d('S1', 20, I1), 'S1', null, tab, { situacao: 'minha' }],
      ['outra conversa e o meu processo não se leu: a dona viva é viva', d('S9', 20, I1), 'S1', null, tab, { situacao: 'viva' }],
      ['a tabela não se leu: outra conversa conta como viva', d('S9', 99, I1), 'S1', minha, null, { situacao: 'viva', ilegivel: 'tabela' }],
      ['a tabela não se leu: a mesma conversa segue minha', d('S1', 99, I1), 'S1', null, null, { situacao: 'minha', ilegivel: 'tabela' }],
      ['a linha do pid está torta', d('S9', 20, I1), 'S1', minha, new Map([[20, { ppid: 1, inicio: '', comm: '', ilegivel: true }]]), { situacao: 'viva', ilegivel: 'linha' }],
      ['início gravado fora da forma, o pid vive: nunca morta (D6)', d('S9', 30, 'ontem de manhã'), 'S1', minha, tab, { situacao: 'viva', ilegivel: 'inicio' }],
      ['início gravado fora da forma, o pid não existe: morta (a prova é o pid)', d('S9', 99, 'ontem de manhã'), 'S1', minha, tab, { situacao: 'morta' }],
      ['sem sessão, o mesmo processo é minha', d('S0', 10, I1), undefined, minha, tab, { situacao: 'minha' }],
      ['sem sessão, outro processo vivo é viva', d('S0', 20, I1), undefined, minha, tab, { situacao: 'viva' }],
    ];
    for (const [nome, dona, sessao, proc, tabela, esperado] of casos) assert.deepEqual(dono.leituraDaDona(dona, sessao, proc, tabela), esperado, nome);
  });
});

describe('recusas da dona e o proxima (T33)', () => {
  test('dona-viva-nada-gravado: T1 em voo da sessão A viva, B roda proxima e cada comando da task: esperar dono_vivo e recusa dono_vivo, 0 bytes no diário', async () => {
    const a = montar({ plano: UMA });
    const A = a.pai('claude-a');
    const B = a.pai('claude-b');
    await iniciarComo(a, A, 'SA');
    const antes = bytesDoDiario(a.amb);
    const efeito = semEfeito(a.amb);
    const p = ok(await a.cli(B, ['proxima', '--vivos', '0'], 'SB'), 'proxima');
    assert.deepEqual(p.acao, { tipo: 'esperar', motivo: 'dono_vivo' });
    for (const args of [['iniciar', 'T1', 'implementador'], ['concluir', 'T1'], ['bloqueio', 'T1', '--negacao', 'x'], ['veredito', 'T1', 'APROVADO', '1', '0', '0'], ['reabrir', 'T1'], ['parar', 'nao_conseguiu']]) {
      const r = await a.cli(B, args, 'SB');
      assert.equal(r.rc, 1, args.join(' '));
      assert.equal(r.j.erro, 'dono_vivo', `${args.join(' ')}: ${r.out}`);
      assert.match(r.j.mensagem, /nada foi gravado/);
    }
    assert.deepEqual(bytesDoDiario(a.amb), antes, 'nenhum byte do diário mudou');
    assert.deepEqual(semEfeito(a.amb), efeito);
    // a dona segue podendo: o mesmo comando da dona não recusa
    assert.equal((await a.cli(A, ['reabrir', 'T1'], 'SA')).rc, 0);
  });

  test('iniciar-e-proxima-na-mesma-regra: A viva conclui T1; B recebe o revisor no proxima, o iniciar aceita, e o proxima seguinte avança', async () => {
    const a = montar({ plano: UMA });
    const A = a.pai('claude-a');
    const B = a.pai('claude-b');
    await iniciarComo(a, A, 'SA');
    a.amb.commitNaWt('T1', 'src/t1.txt');
    ok(await a.cli(A, ['concluir', 'T1'], 'SA'), 'concluir');
    const p1 = ok(await a.cli(B, ['proxima', '--vivos', '0'], 'SB'), 'proxima');
    assert.equal(p1.acao.tipo, 'despachar');
    assert.ok(p1.acao.itens.some((i) => i.task === 'T1' && i.papel === 'revisor'), JSON.stringify(p1.acao));
    ok(await a.cli(B, ['iniciar', 'T1', 'revisor'], 'SB'), 'iniciar revisor');
    assert.equal(donoDe(a.amb).sessao, 'SB', 'a dona do voo novo é B');
    const p2 = ok(await a.cli(B, ['proxima', '--vivos', '1'], 'SB'), 'proxima seguinte');
    assert.notDeepEqual(p2.acao, p1.acao, 'o proxima seguinte avança');
    assert.notEqual(p2.acao.motivo, 'dono_vivo');
    // A, viva, vê agora a task de B: espera
    const pa = ok(await a.cli(A, ['proxima', '--vivos', '0'], 'SA'), 'proxima de A');
    assert.deepEqual(pa.acao, { tipo: 'esperar', motivo: 'dono_vivo' });
  });

  test('dona-morta-retoma-e-troca: o processo de A morre, B recebe retomar, reabre, inicia, e a dona nova é B', async () => {
    const a = montar({ plano: UMA });
    const A = a.pai('claude-a');
    const B = a.pai('claude-b');
    await iniciarComo(a, A, 'SA');
    assert.deepEqual((await a.cli(B, ['proxima', '--vivos', '0'], 'SB')).j.acao, { tipo: 'esperar', motivo: 'dono_vivo' }, 'controle: viva, B espera');
    await A.matar();
    const p = ok(await a.cli(B, ['proxima', '--vivos', '0'], 'SB'), 'proxima');
    assert.deepEqual(p.acao, { tipo: 'retomar', task: 'T1' });
    ok(await a.cli(B, ['reabrir', 'T1'], 'SB'), 'reabrir');
    ok(await a.cli(B, ['iniciar', 'T1', 'implementador'], 'SB'), 'iniciar');
    const d = donoDe(a.amb);
    assert.equal(d.sessao, 'SB');
    assert.equal(d.pid, B.pid);
    assert.equal(d.inicio, B.inicio);
  });

  test('dona-depois-do-clear-continua: a mesma conversa com outro sessionId (o /clear) segue pelo ponteiro, sem reabrir', async () => {
    const a = montar({ plano: UMA });
    const A = a.pai('claude-a');
    await iniciarComo(a, A, 'SA');
    const antes = bytesDoDiario(a.amb);
    const p = ok(await a.cli(A, ['proxima', '--vivos', '1'], 'SA2'), 'proxima depois do /clear');
    assert.deepEqual(p.acao, { tipo: 'continuar', task: 'T1', ponteiro: '.harness/worktrees/T1' });
    const sem = ok(await a.cli(A, ['proxima', '--vivos', '0'], 'SA2'), 'sem agente vivo');
    assert.deepEqual(sem.acao, { tipo: 'retomar', task: 'T1' }, 'sem agente vivo e sem executor orquestrador a tabela manda retomar');
    assert.deepEqual(bytesDoDiario(a.amb), antes, 'proxima não grava');
    // o comando que o continuar manda (concluir) é aceito pela mesma dona, na outra conversa
    a.amb.commitNaWt('T1', 'src/t1.txt');
    ok(await a.cli(A, ['concluir', 'T1'], 'SA2'), 'concluir depois do /clear');
  });

  test('toda-acao-do-nucleo-e-aceita: o comando de cada ação que depende da dona (continuar, retomar, assumir, despachar) é aceito no mesmo diário', async () => {
    // continuar: executor orquestrador, a mesma conversa depois do /clear ⇒ concluir
    {
      const a = montar({ plano: UMA });
      const A = a.pai('claude-a');
      await iniciarComo(a, A, 'SA', 'T1', ['implementador', '--executor', 'orquestrador', '--motivo', 'teste']);
      const p = ok(await a.cli(A, ['proxima', '--vivos', '0'], 'SA2'), 'continuar');
      assert.equal(p.acao.tipo, 'continuar');
      a.amb.commitNaWt('T1', 'src/t1.txt');
      ok(await a.cli(A, ['concluir', p.acao.task], 'SA2'), 'o comando do continuar');
    }
    // retomar: dona morta ⇒ reabrir
    {
      const a = montar({ plano: UMA });
      const A = a.pai('claude-a');
      const B = a.pai('claude-b');
      await iniciarComo(a, A, 'SA');
      await A.matar();
      const p = ok(await a.cli(B, ['proxima', '--vivos', '0'], 'SB'), 'retomar');
      assert.equal(p.acao.tipo, 'retomar');
      ok(await a.cli(B, ['reabrir', p.acao.task], 'SB'), 'o comando do retomar');
    }
    // assumir: evento sem dono ⇒ assumir, e o proxima seguinte avança
    {
      const a = montar({ plano: UMA });
      const B = a.pai('claude-b');
      ok(await a.cli(B, ['abrir', 'T1'], 'SB'));
      semearSemDono(a.amb);
      const p = ok(await a.cli(B, ['proxima', '--vivos', '0'], 'SB'), 'assumir');
      assert.deepEqual(p.acao, { tipo: 'assumir', task: 'T1' });
      ok(await a.cli(B, ['assumir', p.acao.task], 'SB'), 'o comando do assumir');
      assert.deepEqual((await a.cli(B, ['proxima', '--vivos', '0'], 'SB')).j.acao, { tipo: 'retomar', task: 'T1' });
    }
    // despachar: o iniciar que o despacho manda é aceito (a task livre de uma entrega com outra em voo de outra dona)
    {
      const a = montar();
      const A = a.pai('claude-a');
      const B = a.pai('claude-b');
      await iniciarComo(a, A, 'SA');
      const p = ok(await a.cli(B, ['proxima', '--vivos', '0'], 'SB'), 'despachar');
      // com T1 em voo de A só T3 está livre: o dono_vivo de T1 não cala o despacho de T3 (a espera é a última das ações)
      assert.equal(p.acao.tipo, 'despachar', JSON.stringify(p.acao));
      const item = p.acao.itens.find((i) => i.task === 'T3');
      ok(await a.cli(B, ['abrir', item.task], 'SB'));
      ok(await a.cli(B, ['iniciar', item.task, item.papel], 'SB'), 'o comando do despachar');
    }
  });

  test('evento-sem-dono-pede-assumir: sem dono no evento, proxima pede assumir; reabrir e parar nao_conseguiu pedem assumir; concluir e veredito seguem', async () => {
    const a = montar({ plano: UMA });
    const B = a.pai('claude-b');
    ok(await a.cli(B, ['abrir', 'T1'], 'SB'));
    semearSemDono(a.amb);
    const antes = bytesDoDiario(a.amb);
    assert.deepEqual(ok(await a.cli(B, ['proxima', '--vivos', '0'], 'SB')).acao, { tipo: 'assumir', task: 'T1' });
    for (const args of [['reabrir', 'T1'], ['parar', 'nao_conseguiu']]) {
      const r = await a.cli(B, args, 'SB');
      assert.equal(r.rc, 1, args.join(' '));
      assert.equal(r.j.erro, 'sem_dono', r.out);
      assert.match(r.j.mensagem, /assumir T1/);
    }
    assert.deepEqual(bytesDoDiario(a.amb), antes, 'nada gravado nas recusas');
    // terminam o que já corria: concluir e, no revisor, o veredito
    a.amb.commitNaWt('T1', 'src/t1.txt');
    ok(await a.cli(B, ['concluir', 'T1'], 'SB'), 'concluir segue');
    const sha = g(a.amb.wt('T1'), 'rev-parse', 'HEAD').trim();
    a.amb.semear([['task.iniciada', { task: 'T1', papel: 'revisor', sha }]]);
    ok(await a.cli(B, ['veredito', 'T1', 'APROVADO', '1', '0', '0'], 'SB'), 'veredito segue');
  });

  test('reabrir-fora-de-voo-nao-pede-assumir: task concluída sem dona nos eventos (a 2.7.2) reabre como sempre: só a task em voo precisa de dona', () => {
    const amb = ambiente();
    amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.concluida', { task: 'T1', sha: 'a'.repeat(40) }]]);
    const r = amb.cli(['reabrir', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(amb.tipos().filter((t) => t === 'task.reaberta').length, 1);
  });

  test('proxima-alheia-nao-anota-a-fila: só a task de outra dona viva em voo ⇒ o proxima desta sessão não anota os itens como vistos; o da dona anota', async () => {
    const a = montar({ plano: UMA });
    const A = a.pai('claude-a');
    const B = a.pai('claude-b');
    await iniciarComo(a, A, 'SA');
    ok(await a.cli(A, DUVIDA_TECNICA, 'SA'));
    const arq = join(a.amb.dir, '.harness', 'contexto', 'fila.GM-10.json');
    const pb = ok(await a.cli(B, ['proxima', '--vivos', '0'], 'SB'), 'proxima de B');
    assert.equal(pb.acao.tipo, 'resolver', `o item da fila vence a espera: ${JSON.stringify(pb.acao)}`);
    assert.equal(existsSync(arq), false, 'a sessão que só vê a task alheia não anota a fila');
    const pa = ok(await a.cli(A, ['proxima', '--vivos', '1'], 'SA'), 'proxima da dona');
    assert.equal(pa.acao.tipo, 'resolver', JSON.stringify(pa.acao));
    assert.equal(existsSync(arq), true, 'controle: a dona anota');
  });

  test('parar-sem-plano-legivel-segue: o parar nao_conseguiu não depende de plano nem de diário que se leiam (quem não lê não sabe de dona; o parar é o registro de que o loop parou)', () => {
    for (const plano of [null, JSON.stringify({ tasks: [{ id: 'T1' }] })]) {
      const amb = ambiente({ plano });
      const r = amb.cli(['parar', 'nao_conseguiu']);
      assert.equal(r.rc, 0, `${plano}: ${r.out}${r.err}`);
      assert.equal(amb.tipos().filter((t) => t === 'loop.parar').length, 1);
    }
  });

  test('filho-p-nao-e-a-dona: um claude -p aberto no clone da dona, com outra task livre, não grava evento nem anota a fila, e a dona segue a mesma', async () => {
    const a = montar();
    const A = a.pai('claude-a');
    await iniciarComo(a, A, 'SA');
    ok(await a.cli(A, DUVIDA_TECNICA, 'SA'));
    const filho = join(a.claudes, 'claude-p');
    symlinkSync(process.execPath, filho);
    const antes = bytesDoDiario(a.amb);
    const arq = join(a.amb.dir, '.harness', 'contexto', 'fila.GM-10.json');
    const p = await a.cli(A, ['proxima', '--vivos', '0'], 'SP', {}, filho);
    assert.equal(p.rc, 0, p.out + p.err);
    for (const args of [['iniciar', 'T1', 'implementador'], ['reabrir', 'T1'], ['concluir', 'T1'], ['parar', 'nao_conseguiu']]) {
      const r = await a.cli(A, args, 'SP', {}, filho);
      assert.equal(r.j?.erro, 'dono_vivo', `${args.join(' ')}: ${r.out}`);
    }
    assert.deepEqual(bytesDoDiario(a.amb), antes, 'o filho -p não grava evento nenhum');
    assert.equal(existsSync(arq), false, 'o filho -p não anota a fila');
    assert.equal(donoDe(a.amb).sessao, 'SA', 'a dona segue a mesma');
    assert.equal(donoDe(a.amb).pid, A.pid);
  });
});

describe('releitura de dentro do gravar (T33 r1)', () => {
  /**
   * O diário muda DEPOIS de o comando ler a dona e ANTES de o `gravar` ler o diário dele: o `ps` do CLI (1ª chamada depois de armado) roda o de verdade e então grava o evento de outra sessão, viva.
   * É a corrida que a 2ª conferência (dentro do `antes` do `gravar`) existe para pegar: tirar essa conferência deixa o comando gravar por cima da dona nova.
   */
  function injetarNoPs(a, tipo, dados) {
    const real = join(a.psdir, 'ps-filtrado');
    renameSync(join(a.psdir, 'ps'), real);
    const arma = join(a.base, 'ps-armado');
    const feito = join(a.base, 'ps-feito');
    // GM-35 T2: a linha do evento nasce ANTES, por append numa pasta à parte; o ps falso só a copia com cat para events.SC.jsonl (por temporário e rename), 1 vez: com events.SC.jsonl já no diário, não grava.
    // Subir um node dentro do ps passava dos 1,5 s que o produto dá ao ps (src/vaga.ts) sob carga. A sessão SC não tem evento antes da injeção: seq 1 e hash nulo servem.
    const pronta = join(a.base, 'injecao-pronta');
    const gerada = diario.append(pronta, 'SC', { ts: new Date().toISOString(), autor: 't@t', sessao: 'SC', agente: 'orquestrador', tipo, dados });
    assert.equal(gerada.ok, true, `a linha da injeção: ${JSON.stringify(gerada)}`);
    const alvo = join(a.amb.entregas, 'events.SC.jsonl');
    const tmp = join(a.amb.entregas, '.injecao-SC.tmp');
    writeFileSync(join(a.psdir, 'ps'), `#!/bin/sh
"${real}" "$@"; rc=$?
if [ -e "${arma}" ] && [ ! -e "${alvo}" ] && cat "${join(pronta, 'events.SC.jsonl')}" > "${tmp}" && mv "${tmp}" "${alvo}"; then : > "${feito}"; fi
exit $rc
`, { mode: 0o755 });
    return { armar: () => writeFileSync(arma, ''), injetou: () => existsSync(feito) };
  }
  const donaVivaDeC = (a, C) => ({ sessao: 'SC', pid: C.pid, inicio: C.inicio, config: hashDaConta(a.conta) });
  const contar = (a, tipo) => a.amb.eventos().filter((e) => e.tipo === tipo).length;
  /** T1 em voo da A, que morre: para B (sessão `SB`) a dona é morta e o comando segue; `fase` leva a task ao estado do comando. */
  async function emVooDeAMorta(a, A, fase = 'implementando') {
    await iniciarComo(a, A, 'SA');
    if (fase !== 'implementando') {
      a.amb.commitNaWt('T1', 'src/t1.txt');
      ok(await a.cli(A, ['concluir', 'T1'], 'SA'), 'concluir de A');
      ok(await a.cli(A, ['iniciar', 'T1', 'revisor'], 'SA'), 'revisor de A');
    }
    await A.matar();
  }
  test('injecao-sem-node: o ps falso armado grava o evento de SC com um PATH sem node, e o diário relido tem a linha de SC válida (seq 1, hash nulo)', () => {
    const a = montar({ plano: UMA });
    const dono = { sessao: 'SC', pid: 4242, inicio: 'Mon Jan  1 00:00:00 2026', config: hashDaConta(a.conta) };
    const inj = injetarNoPs(a, 'task.assumida', { task: 'T1', dono, prova: 'processo_morto' });
    // o ps falso não cita o node: a injeção é um cat de linha pronta, que cabe nos 1,5 s que o produto dá ao ps
    assert.equal(readFileSync(join(a.psdir, 'ps'), 'utf8').includes(process.execPath), false, 'o ps falso não sobe o node');
    const semNode = join(a.base, 'path-sem-node');
    mkdirSync(semNode, { recursive: true });
    for (const cmd of ['cat', 'mv']) symlinkSync(['/bin', '/usr/bin'].map((d) => join(d, cmd)).find((f) => existsSync(f)), join(semNode, cmd));
    assert.equal(spawnSync('node', ['-v'], { env: { PATH: semNode } }).error?.code, 'ENOENT', 'o PATH do ps não tem node');
    const aoPs = () => execFileSync(join(a.psdir, 'ps'), ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8', env: { PATH: semNode, LC_ALL: 'C', TZ: 'UTC' } });
    const arquivo = join(a.amb.entregas, 'events.SC.jsonl');
    aoPs();
    assert.equal(existsSync(arquivo), false, 'desarmado, o ps não grava nada');
    inj.armar();
    aoPs();
    assert.ok(inj.injetou(), 'o ps falso gravou o evento sem node no PATH');
    const sc = diario.ler(a.amb.entregas).filter((e) => e.sessao === 'SC');
    assert.equal(sc.length, 1);
    assert.deepEqual([sc[0].seq, sc[0].hash_anterior, sc[0].tipo, sc[0].agente, sc[0].dados.dono], [1, null, 'task.assumida', 'orquestrador', dono]);
    assert.deepEqual(diario.lerEstrito(a.amb.entregas).ok, true, 'o diário relido é válido');
    // 1 vez: com o arquivo de SC já no diário, o ps falso não grava por cima (nem o conteúdo de outra marca)
    const marca = readFileSync(arquivo, 'utf8').replace('"seq":1', '"seq":1,"marca":"x"');
    assert.notEqual(marca, readFileSync(arquivo, 'utf8'), 'a marca mudou o arquivo');
    writeFileSync(arquivo, marca);
    aoPs();
    assert.equal(readFileSync(arquivo, 'utf8'), marca, 'a injeção não regrava o diário de SC');
  });

  const CASOS = [
    { comando: 'concluir', fase: 'implementando', args: ['concluir', 'T1'], evento: 'task.concluida', prep: (a) => a.amb.commitNaWt('T1', 'src/t1.txt') },
    { comando: 'bloqueio', fase: 'implementando', args: ['bloqueio', 'T1', '--negacao', 'x'], evento: 'task.bloqueada' },
    { comando: 'veredito', fase: 'em_revisao', args: ['veredito', 'T1', 'APROVADO', '1', '0', '0'], evento: 'review.veredito' },
    { comando: 'reabrir', fase: 'implementando', args: ['reabrir', 'T1'], evento: 'task.reaberta' },
  ];
  for (const caso of CASOS) {
    test(`releitura-na-trava-${caso.comando}: outra sessão viva assume T1 entre a leitura e a gravação: ${caso.comando} recusa dono_vivo e não grava ${caso.evento}`, async () => {
      const a = montar({ plano: UMA });
      const A = a.pai('claude-a');
      const B = a.pai('claude-b');
      const C = a.pai('claude-c');
      await emVooDeAMorta(a, A, caso.fase);
      caso.prep?.(a);
      const inj = injetarNoPs(a, 'task.assumida', { task: 'T1', dono: donaVivaDeC(a, C), prova: 'processo_morto' });
      const antes = contar(a, caso.evento);
      inj.armar();
      const r = await a.cli(B, caso.args, 'SB');
      assert.ok(inj.injetou(), 'a outra sessão gravou no meio do comando');
      assert.equal(r.rc, 1, r.out + r.err);
      assert.equal(r.j.erro, 'dono_vivo', r.out);
      assert.equal(contar(a, caso.evento), antes, `${caso.evento} não foi gravado por cima da dona nova`);
      assert.equal(contar(a, 'task.assumida'), 1, 'o evento da outra sessão está no diário');
      assert.equal(donoDe(a.amb).sessao, 'SC', 'a dona segue a outra sessão');
    });
  }

  test('releitura-na-trava-parar: outra sessão viva assume T1 entre a leitura e a gravação: parar nao_conseguiu recusa dono_vivo e não grava loop.parar', async () => {
    const a = montar({ plano: UMA });
    const A = a.pai('claude-a');
    const B = a.pai('claude-b');
    const C = a.pai('claude-c');
    await emVooDeAMorta(a, A);
    const inj = injetarNoPs(a, 'task.assumida', { task: 'T1', dono: donaVivaDeC(a, C), prova: 'processo_morto' });
    const antes = contar(a, 'loop.parar');
    inj.armar();
    const r = await a.cli(B, ['parar', 'nao_conseguiu'], 'SB');
    assert.ok(inj.injetou(), 'a outra sessão gravou no meio do comando');
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'dono_vivo', r.out);
    assert.equal(contar(a, 'loop.parar'), antes, 'loop.parar não foi gravado por cima da dona nova');
    assert.equal(contar(a, 'task.assumida'), 1, 'o evento da outra sessão está no diário');
    assert.equal(donoDe(a.amb).sessao, 'SC', 'a dona segue a outra sessão');
  });

  test('releitura-na-trava-iniciar: a task que entra em voo de outra sessão no meio do iniciar recusa pela tabela (a 2ª conferência do iniciar não tem como disparar: nenhum estado em voo aceita task.iniciada)', async () => {
    const a = montar({ plano: UMA });
    const B = a.pai('claude-b');
    const C = a.pai('claude-c');
    ok(await a.cli(B, ['abrir', 'T1'], 'SB'));
    const inj = injetarNoPs(a, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: donaVivaDeC(a, C) });
    inj.armar();
    const r = await a.cli(B, ['iniciar', 'T1', 'implementador'], 'SB');
    assert.ok(inj.injetou(), 'a outra sessão gravou no meio do comando');
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'transicao_invalida', r.out);
    assert.equal(contar(a, 'task.iniciada'), 1, 'só a da outra sessão');
    assert.equal(donoDe(a.amb).sessao, 'SC');
  });
});

describe('assumir (T33)', () => {
  const VIVA = (pid, cwd, extra = {}) => ({ id: `s${pid}`, name: 'outra', cwd, state: 'idle', pid, sessionId: `sid-${pid}`, ...extra });
  /** Uma `task.iniciada` sem dono e a worktree dela: o evento da 2.7.2, sem outra sessão no checkout. B é a sessão que assume. */
  async function semDonoComB(a) {
    const B = a.pai('claude-b');
    ok(await a.cli(B, ['abrir', 'T1'], 'SB'));
    semearSemDono(a.amb);
    return B;
  }
  const recusado = async (a, B, erro, rotulo = '') => {
    const antes = bytesDoDiario(a.amb);
    const r = await a.cli(B, ['assumir', 'T1'], 'SB');
    assert.equal(r.rc, 1, `${rotulo} ${r.out}`);
    assert.equal(r.j.erro, erro, `${rotulo} ${r.out}`);
    assert.match(r.j.mensagem, /nada foi gravado/);
    assert.deepEqual(bytesDoDiario(a.amb), antes, `${rotulo}: nada gravado`);
    return r;
  };
  const assumiu = async (a, B, prova) => {
    const r = await a.cli(B, ['assumir', 'T1'], 'SB');
    assert.equal(r.rc, 0, r.out + r.err);
    const e = a.amb.eventos().filter((x) => x.tipo === 'task.assumida').at(-1);
    assert.deepEqual(Object.keys(e.dados).sort(), ['dono', 'prova', 'task']);
    assert.equal(e.dados.prova, prova);
    assert.equal(e.dados.dono.sessao, 'SB');
    assert.equal(e.dados.dono.pid, B.pid);
    assert.equal(e.dados.dono.inicio, B.inicio);
    assert.equal(donoDe(a.amb).sessao, 'SB');
    return e;
  };

  test('assumir-sem-dono-grava-a-dona: a task sem dona, sem outra sessão no checkout, é assumida (prova sem_dono) e o proxima seguinte vê a nova dona', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    await assumiu(a, B, 'sem_dono');
    assert.deepEqual((await a.cli(B, ['proxima', '--vivos', '0'], 'SB')).j.acao, { tipo: 'retomar', task: 'T1' });
    // o claude falso foi consultado (uma vez por conta conhecida) e só com `agents --json --all`
    assert.ok(a.chamadas().length >= 1);
    assert.ok(a.chamadas().every((c) => c.argv.join(' ') === 'agents --json --all'));
  });

  test('assumir-dona-morta: a dona com processo morto é assumida com prova processo_morto', async () => {
    const a = montar({ plano: UMA });
    const A = a.pai('claude-a');
    const B = a.pai('claude-b');
    await iniciarComo(a, A, 'SA');
    const r0 = await a.cli(B, ['assumir', 'T1'], 'SB');
    assert.equal(r0.j.erro, 'dono_vivo', 'controle: com A viva, recusa');
    await A.matar();
    await assumiu(a, B, 'processo_morto');
    assert.equal(donoDe(a.amb).config, hashDaConta(a.conta));
  });

  test('assumir-ja-e-a-dona: a dona (ou a mesma conversa depois do /clear) não assume de si mesma: nada gravado', async () => {
    const a = montar({ plano: UMA });
    const A = a.pai('claude-a');
    await iniciarComo(a, A, 'SA');
    for (const sessao of ['SA', 'SA2']) {
      const antes = bytesDoDiario(a.amb);
      const r = await a.cli(A, ['assumir', 'T1'], sessao);
      assert.equal(r.j.erro, 'ja_e_a_dona', r.out);
      assert.deepEqual(bytesDoDiario(a.amb), antes);
    }
  });

  test('assumir-recusa-com-sessao-viva: outra sessão viva com cwd neste checkout recusa sessao_viva_no_checkout, também por link e com cwd vazio (a sessão que não prova ausência)', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    const outra = a.pai('claude-o');
    const link = join(a.base, 'link-do-checkout');
    symlinkSync(a.amb.dir, link);
    for (const [rotulo, cwd] of [['cwd igual', a.amb.dir], ['cwd por link (f)', link], ['cwd vazio (g)', '']]) {
      a.agentes(a.conta, [VIVA(outra.pid, cwd)]);
      const r = await recusado(a, B, 'sessao_viva_no_checkout', rotulo);
      assert.match(r.j.mensagem, /feche a outra sessão/);
    }
    // controle: a mesma sessão fora do checkout não recusa; parada (sem pid) não é viva
    a.agentes(a.conta, [VIVA(outra.pid, join(a.base, 'longe')), VIVA(outra.pid + 1, a.amb.dir, { pid: undefined, state: 'done' })]);
    await assumiu(a, B, 'sem_dono');
  });

  test('assumir-sessao-viva-sem-cwd-recusa: sessão viva com pid e sem cwd legível (cwd ausente ou vazio) conta como no checkout, mesmo com a dona morta e o `dono` no evento; o CLI roda de fora do checkout (r2 MAJOR 2)', async () => {
    const a = montar({ plano: UMA });
    const A = a.pai('claude-a');
    const B = a.pai('claude-b');
    const outra = a.pai('claude-o');
    await iniciarComo(a, A, 'SA');
    await A.matar();
    // o CLI de B roda numa worktree ligada FORA do checkout: o cwd vazio, resolvido pelo realpath/resolve, cairia em pasta de fora e não recusaria sem a cláusula
    const fora = join(a.base, 'fora-do-checkout');
    g(a.amb.dir, 'worktree', 'add', '-q', '-b', 'wt-fora', fora);
    const doFora = (args) => B.rodar(SCRIPT, [...args, '--entrega', 'GM-10'], a.env('SB'), fora);
    for (const [rotulo, entrada] of [
      ['cwd ausente', { name: 'outra', state: 'idle', pid: outra.pid, sessionId: 'sid-outra' }],
      ['cwd vazio', { name: 'outra', state: 'idle', pid: outra.pid, sessionId: 'sid-outra', cwd: '' }],
    ]) {
      a.agentes(a.conta, [entrada]);
      const antes = bytesDoDiario(a.amb);
      const r = await doFora(['assumir', 'T1']);
      assert.equal(r.rc, 1, `${rotulo} ${r.out}${r.err}`);
      assert.equal(r.j.erro, 'sessao_viva_no_checkout', `${rotulo} ${r.out}`);
      assert.deepEqual(bytesDoDiario(a.amb), antes, `${rotulo}: nada gravado`);
    }
    // controle: a mesma sessão com cwd fora do checkout não recusa por isso
    a.agentes(a.conta, [{ name: 'outra', state: 'idle', pid: outra.pid, sessionId: 'sid-outra', cwd: join(a.base, 'longe') }]);
    const r = await doFora(['assumir', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
  });

  test('assumir-recusa-sessao-em-subpasta-ou-worktree-do-checkout: o cwd dentro do checkout (subpasta, .harness/worktrees/<task>, por link) conta como no checkout; o vizinho de nome parecido e a pasta de fora não', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    const outra = a.pai('claude-o');
    const sub = join(a.amb.dir, 'sub', 'fundo');
    const wt = join(a.amb.dir, '.harness', 'worktrees', 'T9');
    const viz = `${a.amb.dir}-vizinho`;
    for (const d of [sub, wt, viz]) mkdirSync(d, { recursive: true });
    const linkSub = join(a.base, 'link-da-subpasta');
    symlinkSync(sub, linkSub);
    for (const [rotulo, cwd] of [['subpasta', sub], ['worktree da task', wt], ['subpasta por link', linkSub], ['subpasta com barra no fim', `${sub}/`]]) {
      a.agentes(a.conta, [VIVA(outra.pid, cwd)]);
      await recusado(a, B, 'sessao_viva_no_checkout', rotulo);
    }
    // controle: o irmão de nome parecido (prefixo sem separador) e uma pasta de fora não são o checkout
    a.agentes(a.conta, [VIVA(outra.pid, viz), VIVA(outra.pid + 1, a.base)]);
    await assumiu(a, B, 'sem_dono');
  });

  test('assumir-ve-sessao-sem-id: a sessão de terminal viva (sem id) neste checkout também recusa', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    const outra = a.pai('claude-o');
    a.agentes(a.conta, [{ name: 'terminal', cwd: a.amb.dir, state: 'idle', pid: outra.pid, sessionId: 'sid-terminal' }]);
    await recusado(a, B, 'sessao_viva_no_checkout');
  });

  test('assumir-a-propria-sessao-nao-e-outra (h): a lista que traz a própria sessão (pelo pid, ou pelo sessionId depois do /clear) não recusa', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    a.agentes(a.conta, [VIVA(B.pid, a.amb.dir, { sessionId: 'outro-id-depois-do-clear' })]);
    await assumiu(a, B, 'sem_dono');
    const a2 = montar({ plano: UMA });
    const B2 = await semDonoComB(a2);
    const pidQualquer = a2.pai('claude-q').pid;
    a2.agentes(a2.conta, [VIVA(pidQualquer, a2.amb.dir, { sessionId: 'SB' })]);
    await assumiu(a2, B2, 'sem_dono');
  });

  test('assumir-com-outra-conta: a dona e a sessão vizinha na outra conta (registrada como vaga): a lista da outra conta é lida e recusa; conta da dona fora das conhecidas recusa conta_nao_consultavel', async () => {
    const a = montar({ plano: UMA });
    const conta2 = join(a.base, 'conta2');
    const A = a.pai('claude-a');
    const B = a.pai('claude-b');
    const vizinha = a.pai('claude-v');
    mkdirSync(conta2, { recursive: true });
    // A inicia a task na conta2: o evento guarda só o hash dela
    ok(await a.cli(A, ['abrir', 'T1'], 'SA'));
    ok(await a.cli(A, ['iniciar', 'T1', 'implementador'], 'SA', { CLAUDE_CONFIG_DIR: conta2 }));
    assert.equal(donoDe(a.amb).config, hashDaConta(conta2));
    await A.matar();
    // a conta2 não é conhecida: não dá para saber quem mais vive nela
    await recusado(a, B, 'conta_nao_consultavel', 'conta da dona desconhecida');
    // a saída da recusa, seguida até o fim: `vaga registrar` a partir da outra conta (o comando real), e o assumir repetido lê a lista dela
    const reg = await a.cli(B, ['vaga', 'registrar', 'vaga-a', '--raiz', a.clone], 'SB', { CLAUDE_CONFIG_DIR: conta2 });
    assert.equal(reg.rc, 0, reg.out + reg.err);
    a.agentes(a.conta, []);
    a.agentes(conta2, [VIVA(vizinha.pid, a.amb.dir)]);
    await recusado(a, B, 'sessao_viva_no_checkout', 'vizinha na outra conta');
    // a conversão {conta, raiz} ⇒ {conta, cwd: raiz, env}: a outra conta é lida na raiz da vaga, com a conta dela; a da sessão, na raiz da entrega
    const daConta2 = a.chamadas().filter((c) => c.k === chaveDaConta(conta2));
    assert.ok(daConta2.length > 0, 'a conta2 foi consultada com o ambiente dela');
    assert.ok(daConta2.every((c) => realpathSync(c.cwd) === realpathSync(a.clone)), 'a conta2 é lida na raiz da vaga');
    const daPropria = a.chamadas().filter((c) => c.k === chaveDaConta(a.conta));
    assert.ok(daPropria.length > 0 && daPropria.every((c) => realpathSync(c.cwd) === realpathSync(a.amb.dir)), 'a conta da sessão é lida na raiz da entrega');
    a.agentes(conta2, [VIVA(vizinha.pid, join(a.base, 'longe'))]);
    await assumiu(a, B, 'processo_morto');
  });

  test('assumir-conta-sem-leitura: conta conhecida sem leitura (rc 1, saída que não é lista, entrada descartada) recusa conta_nao_consultavel, nunca vale como vazia (D1 e D2)', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    a.modo(a.conta, 'rc1');
    await recusado(a, B, 'agentes_sem_resposta', 'rc 1'); // GM-32 T42 (muda asserção): o rc ≠ 0 não é conta desconhecida: manda repetir
    a.modo(a.conta, 'lixo');
    await recusado(a, B, 'conta_nao_consultavel', 'lixo');
    a.modo(a.conta, 'ok');
    // a outra conta (registrada) sem leitura: uma só conta falha e basta
    const conta2 = join(a.base, 'conta2');
    a.registrar(conta2);
    a.agentes(a.conta, []);
    a.modo(conta2, 'rc1');
    await recusado(a, B, 'agentes_sem_resposta', 'outra conta sem leitura'); // GM-32 T42 (muda asserção)
    a.modo(conta2, 'ok');
    await assumiu(a, B, 'sem_dono'); // controle: com a leitura de volta o assumir não recusa por conta
  });

  test('decisao-1-descartadas-e-leitura-que-falha-recusam: entrada descartada (pid em texto) ou toda entrada ilegível ou claude agents que falha ⇒ conta_nao_consultavel e nada gravado; a morte da dona só vem da tabela de processos', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    const longe = join(a.base, 'longe');
    // descartadas > 0: a lista não foi lida inteira, e a entrada descartada pode ser uma sessão viva neste checkout
    a.agentes(a.conta, [{ name: 'x', cwd: a.amb.dir, state: 'idle', pid: '123' }, { name: 'y', cwd: longe, state: 'idle' }]);
    const r = await recusado(a, B, 'conta_nao_consultavel', 'D1 descartadas > 0');
    assert.match(r.j.mensagem, /`vaga registrar`/);
    assert.doesNotMatch(r.j.mensagem, /esperar|coordenacao/, 'GM-32 T42: conta que nenhuma leitura explica manda registrar a vaga, não esperar');
    // ok: false por `entradas`: toda entrada é ilegível
    a.agentes(a.conta, [{ pid: 'x' }, 7]);
    await recusado(a, B, 'conta_nao_consultavel', 'D1 ok:false por entradas');
    // ok: false por rc
    a.agentes(a.conta, []);
    a.modo(a.conta, 'rc1');
    await recusado(a, B, 'agentes_sem_resposta', 'D1 ok:false por rc'); // GM-32 T42 (muda asserção)
    a.modo(a.conta, 'ok');
    // a lista inteira legível, sem sessão no checkout, deixa assumir (a morte da dona não dependeu de nenhuma leitura de conta)
    a.agentes(a.conta, [VIVA(B.pid, longe)]);
    await assumiu(a, B, 'sem_dono');
  });

  test('claude-agents-lento-manda-repetir: o `claude agents` acima do prazo (2 s) recusa agentes_sem_resposta, que manda repetir e não manda `vaga registrar`; nada gravado; o controle sem lentidão assume (T42a)', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    a.agentes(a.conta, []);
    a.modo(a.conta, 'lento');
    const t0 = Date.now();
    const r = await recusado(a, B, 'agentes_sem_resposta', 'prazo vencido');
    assert.ok(Date.now() - t0 < 20000, 'o prazo corta o claude agents: não espera os 30 s dele');
    assert.match(r.j.mensagem, /repita o assumir/);
    assert.doesNotMatch(r.j.mensagem, /vaga registrar/, 'a conta é conhecida: registrar vaga não resolve');
    a.modo(a.conta, 'ok');
    await assumiu(a, B, 'sem_dono');
  });

  test('claude-agents-com-erro-manda-repetir: o `claude agents` que sai com rc ≠ 0 recusa agentes_sem_resposta (repita), e a mensagem não cita `vaga registrar`', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    a.modo(a.conta, 'rc1');
    const r = await recusado(a, B, 'agentes_sem_resposta', 'rc 1');
    assert.match(r.j.mensagem, /repita o assumir/);
    assert.doesNotMatch(r.j.mensagem, /vaga registrar|PATH/);
  });

  test('claude-ausente-do-path: com o PATH sem `claude` (spawn real, ENOENT) o assumir recusa claude_ausente, que não manda repetir; não vira agentes_sem_resposta nem conta_nao_consultavel (T42e)', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    const PATH = `${a.psdir}:${gitDoPath(join(a.base, 'git-do-path'))}:/usr/bin:/bin`; // a pasta nova só tem o `git` (o de /usr/bin pode estar parado)
    assert.equal(PATH.split(':').some((d) => existsSync(join(d, 'claude'))), false, 'o PATH do caso não pode ter nenhum claude');
    const antes = bytesDoDiario(a.amb);
    const r = await a.cli(B, ['assumir', 'T1'], 'SB', { PATH });
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'claude_ausente', r.out);
    assert.match(r.j.mensagem, /não está no PATH/);
    assert.match(r.j.mensagem, /nada foi gravado/);
    assert.doesNotMatch(r.j.mensagem, /repita o assumir/, 'claude_ausente não manda repetir');
    assert.match(r.j.mensagem, /repetir o assumir não resolve/);
    assert.doesNotMatch(r.j.mensagem, /vaga registrar/);
    assert.deepEqual(bytesDoDiario(a.amb), antes, 'nada gravado');
  });

  test('conta-desconhecida-segue-conta-nao-consultavel: a conta da dona fora das conhecidas e a saída que não é lista seguem conta_nao_consultavel com `vaga registrar`, nunca agentes_sem_resposta nem claude_ausente', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    a.modo(a.conta, 'lixo');
    const r = await recusado(a, B, 'conta_nao_consultavel', 'saída que não é lista');
    assert.match(r.j.mensagem, /`vaga registrar`/);
  });

  test('dono-vivo-oferece-a-espera: a recusa dono_vivo (dona viva) oferece `esperar --motivo coordenacao --ref <task> --ate`, e o comando oferecido existe e declara a espera (T42d)', async () => {
    const a = montar({ plano: UMA });
    const A = a.pai('claude-a');
    const B = a.pai('claude-b');
    await iniciarComo(a, A, 'SA');
    const antes = bytesDoDiario(a.amb);
    const r = await a.cli(B, ['assumir', 'T1'], 'SB');
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'dono_vivo', r.out);
    assert.match(r.j.mensagem, /esperar --motivo coordenacao --ref T1 --ate <HH:MM>/);
    assert.deepEqual(bytesDoDiario(a.amb), antes, 'a recusa não grava');
    // o comando oferecido existe: a mesma sessão que recusou declara a espera pela forma da mensagem
    const e = await a.cli(B, ['esperar', '--motivo', 'coordenacao', '--ref', 'T1', '--ate', new Date(Date.now() + 3600000).toISOString()], 'SB');
    assert.equal(e.rc, 0, e.out + e.err);
  });

  test('decisao-2-ilegiveis-recusa: registro de vaga torto ou pasta de estado que não se lista recusa conta_nao_consultavel; pasta que não existe (ENOENT) não recusa', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    assert.equal(existsSync(a.estado), false);
    // ENOENT: lista vazia de vagas, a única conta é a da sessão
    const a1 = await a.cli(B, ['assumir', 'T1'], 'SB');
    assert.equal(a1.rc, 0, a1.out + a1.err);
    // registro torto (arquivo que não se lê)
    const b = montar({ plano: UMA });
    const B2 = await semDonoComB(b);
    mkdirSync(b.estado, { recursive: true });
    writeFileSync(join(b.estado, 'vaga-torta.json'), '{ isto não é json');
    await recusado(b, B2, 'conta_nao_consultavel', 'registro torto');
    // pasta de estado que não se lista (é um arquivo, não pasta)
    const c = montar({ plano: UMA });
    const B3 = await semDonoComB(c);
    writeFileSync(c.estado, 'sou arquivo');
    await recusado(c, B3, 'conta_nao_consultavel', 'pasta ilegível');
  });

  test('assumir-3a-checagem: sem dono no evento, processo claude vivo que nenhuma conta lida explica recusa; Claude, Claude Helper, iTermServer-x.y.z e os auxiliares bg não contam (i)', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    // o que não é `claude` (a caixa exata) e os auxiliares: o `ps` do teste os mostra, e a checagem os ignora
    const fora = [];
    for (const nome of ['Claude', 'Claude Helper', 'iTermServer-3.7.7', 'claude-bg-spare', 'claude-bg-pty-host']) {
      const link = join(a.claudes, nome);
      symlinkSync(process.execPath, link);
      const p = spawn(link, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
      todosOsPais.push(p);
      fora.push(p);
    }
    await new Promise((r) => setTimeout(r, 400));
    const tabela = V.tabelaDeProcessos();
    for (const p of fora) assert.ok(tabela.has(p.pid), `o ps do teste mostra o processo ${p.pid}`);
    await assumiu(a, B, 'sem_dono');
    // um claude vivo que a lista não traz: recusa. Explicado por uma conta lida, não
    const b = montar({ plano: UMA });
    const B2 = await semDonoComB(b);
    const orfao = b.pai('claude-orfao');
    await recusado(b, B2, 'conta_nao_consultavel', 'claude vivo sem explicação');
    b.agentes(b.conta, [VIVA(orfao.pid, join(b.base, 'longe'))]);
    await assumiu(b, B2, 'sem_dono');
  });

  // GM-32 T39 (muda asserção, backlog 407): com o pid nulo a recusa cita a sessão da dona no `claude --resume <id>` e, para a sessão que acabou, o `/liberar` que o dono digita (a T33 o negava: a confirmação nasce aqui)
  test('assumir-dona-ilegivel-recusa (T39n): a dona gravada sem processo (pid nulo) conta como viva: dona_ilegivel com `claude --resume <id da dona>` e o /liberar do dono, e o proxima espera', async () => {
    const a = montar({ plano: UMA });
    const B = a.pai('claude-b');
    ok(await a.cli(B, ['abrir', 'T1'], 'SB'));
    a.amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador', dono: SEM_PROCESSO('SX', { config: hashDaConta(a.conta) }) }]]);
    const r = await recusado(a, B, 'dona_ilegivel', 'pid nulo');
    assert.match(r.j.mensagem, /só a própria dona a tira daí: volte à sessão dela com `claude --resume SX`/);
    assert.match(r.j.mensagem, /se a sessão acabou e você tem certeza, o dono digita `\/gabarito-mestre:liberar T1` num terminal/);
    assert.deepEqual((await a.cli(B, ['proxima', '--vivos', '0'], 'SB')).j.acao, { tipo: 'esperar', motivo: 'dono_vivo' });
  });

  test('decisao-3-inicio-fora-da-forma-nunca-morta: o pid vive e o início gravado não é um início ⇒ dona_ilegivel (viva), nunca morta; o caso de pid gravado manda repetir e nunca o --resume', async () => {
    const a = montar({ plano: UMA });
    const B = a.pai('claude-b');
    const vivo = a.pai('claude-vivo');
    ok(await a.cli(B, ['abrir', 'T1'], 'SB'));
    a.amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador', dono: { sessao: 'SX', pid: vivo.pid, inicio: 'ontem de manhã', config: hashDaConta(a.conta) } }]]);
    const r = await recusado(a, B, 'dona_ilegivel', 'D3 início fora da forma');
    assert.match(r.j.mensagem, /repita o assumir depois/);
    assert.match(r.j.mensagem, /liberar recusa nesse caso/);
    assert.doesNotMatch(r.j.mensagem, /--resume/);
    assert.deepEqual((await a.cli(B, ['proxima', '--vivos', '0'], 'SB')).j.acao, { tipo: 'esperar', motivo: 'dono_vivo' });
    assert.equal(donoDe(a.amb).sessao, 'SX', 'a dona segue a gravada');
  });

  test('assumir-ps-ilegivel-e-viva (e): o ps que sai com rc 2 e texto em stderr dá tabela nula: a dona com pid gravado é dona_ilegivel, não morta; com o ps que lê, o mesmo evento é dona morta', async () => {
    const a = montar({ plano: UMA });
    const B = a.pai('claude-b');
    ok(await a.cli(B, ['abrir', 'T1'], 'SB'));
    a.amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador', dono: { sessao: 'SX', pid: 999999, inicio: V.inicioDoProcesso(B.pid), config: hashDaConta(a.conta) } }]]);
    const antes = bytesDoDiario(a.amb);
    const env = a.env('SB');
    env.PATH = `${join(AQUI, 'fixtures', 'gm27', 'ps-ilegivel')}:${env.PATH}`;
    const r = await B.rodar(SCRIPT, ['assumir', 'T1'], env, a.amb.dir);
    assert.equal(r.j.erro, 'dona_ilegivel', r.out);
    const p = await B.rodar(SCRIPT, ['proxima', '--vivos', '0'], env, a.amb.dir);
    assert.deepEqual(p.j.acao, { tipo: 'esperar', motivo: 'dono_vivo' });
    assert.ok(p.j.aviso.some((x) => /tabela de processos não pôde ser lida/.test(x)), JSON.stringify(p.j.aviso));
    assert.deepEqual(bytesDoDiario(a.amb), antes);
    const ok2 = await a.cli(B, ['assumir', 'T1'], 'SB');
    assert.equal(ok2.rc, 0, ok2.out + ok2.err);
  });

  test('decisao-5-posse-e-forma-antes-de-consultar-o-claude (assumir-uso-nao-consulta-o-claude): a forma e a posse vêm antes do claude agents (uso, sessão ausente, task fora do plano e task fora de voo recusam com 0 chamadas)', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    const antes = bytesDoDiario(a.amb);
    for (const [args, sessao, erro, rc] of [
      [['assumir'], 'SB', 'uso', 2],
      [['assumir', 'T1', 'T2'], 'SB', 'uso', 2],
      [['assumir', 'T1'], null, 'sessao_ausente', 1],
      [['assumir', 'T9'], 'SB', 'task_fora_do_plano', 1],
      [['assumir', 'T2'], 'SB', 'nao_em_voo', 1],
    ]) {
      const r = await a.cli(B, args, sessao);
      assert.equal(r.rc, rc, `${args.join(' ')} ${r.out}`);
      assert.equal(r.j.erro, erro, `${args.join(' ')} ${r.out}`);
    }
    assert.deepEqual(a.chamadas(), [], 'nenhuma consulta ao claude agents');
    assert.deepEqual(bytesDoDiario(a.amb), antes);
  });

  test('decisao-5-excecao-do-modulo-nao-vaza: o erro que o módulo lança com caminho e marcador vira `excecao` (rc 1), sem o texto, e nada é gravado', async () => {
    const a = montar({ plano: UMA });
    const B = await semDonoComB(a);
    const copia = novoTmp('gates-copia-');
    const gates = join(AQUI, '..');
    cpSync(join(gates, 'scripts'), join(copia, 'scripts'), { recursive: true });
    for (const d of ['dist', 'lib']) symlinkSync(join(gates, d), join(copia, d));
    cpSync(join(gates, 'package.json'), join(copia, 'package.json'));
    const arq = join(copia, 'scripts', 'loop-dono.mjs');
    const texto = readFileSync(arq, 'utf8');
    const original = 'await lerContas({ rodar: deps.rodar, contas })';
    assert.ok(texto.includes(original), 'a leitura das contas mudou de forma');
    const marcador = 'MARCADOR-QUE-NAO-PODE-SAIR';
    writeFileSync(arq, texto.replace(original, `await (async () => { throw new Error('falhou em /Users/alguem/conta-secreta ${marcador}'); })()`));
    const antes = bytesDoDiario(a.amb);
    const r = await B.rodar(join(copia, 'scripts', 'loop.mjs'), ['assumir', 'T1'], a.env('SB'), a.amb.dir);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'excecao');
    assert.ok(!r.out.includes(marcador) && !r.err.includes(marcador) && !r.out.includes('conta-secreta'), 'o texto da exceção saiu');
    assert.deepEqual(bytesDoDiario(a.amb), antes);
  });

  test('dois-assumir-um-ganha: a releitura depois do append: quem perdeu desfaz o seu e recusa dono_vivo, e a dona é a primeira por ordem (em processo, com a corrida forçada)', async () => {
    const a = montar({ plano: UMA });
    const conta = a.conta;
    const entregas = a.amb.entregas;
    const dad = { task: 'T1', papel: 'implementador', dono: { sessao: 'SX', pid: 999999, inicio: 'Mon Jan  1 00:00:00 2024', config: hashDaConta(conta) } };
    a.amb.semear([['task.iniciada', dad]]); // a dona morta
    let ts = Date.now() + 10000;
    const proximoTs = () => new Date(ts++).toISOString();
    const rival = { sessao: 'SR', pid: null, inicio: null, config: hashDaConta(conta) };
    const c = { raiz: a.amb.dir, cwd: a.amb.dir, entrega: 'GM-10', dirEntrega: entregas, sessao: 'loop', sessaoDoContexto: 'SB' };
    const env = a.env('SB');
    const gravar = (c2, _plano, tipo, dados, antes) => {
      const lidos = diario.ler(c2.dirEntrega);
      const minhas = lidos.filter((e) => e.sessao === c2.sessao).map((e) => e.seq);
      const tsDoRival = proximoTs(); // o rival grava ANTES desta sessão: o ts dele vem primeiro
      const candidato = { seq: (minhas.length ? Math.max(...minhas) : 0) + 1, ts: proximoTs(), sessao: c2.sessao, tipo, dados };
      if (antes !== undefined) antes(candidato, lidos);
      // a outra sessão grava ANTES do append desta, depois de ela ter conferido (a corrida)
      if (dados.dono.sessao === 'SB' && !gravar.rival) {
        gravar.rival = true;
        const r = diario.append(entregas, 'SR', { ts: tsDoRival, autor: 't@t', sessao: 'SR', agente: 'orquestrador', tipo: 'task.assumida', dados: { task: 'T1', dono: rival, prova: 'processo_morto' } });
        assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
      }
      const r = diario.append(c2.dirEntrega, c2.sessao, { ts: candidato.ts, autor: 't@t', sessao: c2.sessao, agente: 'orquestrador', tipo, dados });
      assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
      return { tipo, ...dados };
    };
    const deps = {
      cwd: a.amb.dir, flags: {}, Falha: class Falha extends Error { constructor(erro, mensagem, extra = {}, rc = 1) { super(mensagem); this.erro = erro; this.extra = extra; this.rc = rc; } },
      gravar, gravarSemPlano: () => { throw new Error('não grava sem plano'); }, lerDiarioEstrito: (dir) => diario.ler(dir), contexto: () => c,
      carregarPlano: () => UMA, raizDe: () => a.amb.dir, rodar: rodarProcesso, agora: Date.now, env,
    };
    await assert.rejects(dono.assumir(deps, ['T1'], {}), (e) => { assert.equal(e.erro, 'dono_vivo'); return true; });
    const d = donaDaTask(diario.ler(entregas), 'T1');
    assert.equal(d.sessao, 'SR', 'a primeira por ordem é a dona');
    // 3 eventos de dona depois do semeado: o do rival, o desta sessão e o que devolve a dona ao rival
    const assumidas = diario.ler(entregas).filter((e) => e.tipo === 'task.assumida');
    assert.deepEqual(assumidas.map((e) => e.dados.dono.sessao).sort(), ['SB', 'SR', 'SR']);
  });

  /** O `assumir` em processo, com a `gravar` do teste no lugar da do CLI: `entre(candidato)` roda DEPOIS da conferência (`antes`) e ANTES do append, onde outra sessão pode gravar. */
  function assumirEmProcesso(a, entre, { tsDoCandidato } = {}) {
    const entregas = a.amb.entregas;
    const c = { raiz: a.amb.dir, cwd: a.amb.dir, entrega: 'GM-10', dirEntrega: entregas, sessao: 'loop', sessaoDoContexto: 'SB' };
    const gravar = (c2, _plano, tipo, dados, antes) => {
      const lidos = diario.ler(c2.dirEntrega);
      const candidato = { ts: tsDoCandidato ?? new Date().toISOString(), tipo, dados };
      if (antes !== undefined) antes(candidato, diario.ler(c2.dirEntrega));
      entre(candidato, lidos);
      const r = diario.append(c2.dirEntrega, c2.sessao, { ts: candidato.ts, autor: 't@t', sessao: c2.sessao, agente: 'orquestrador', tipo, dados });
      assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
      return { tipo, ...dados };
    };
    const deps = {
      cwd: a.amb.dir, flags: {}, Falha: class Falha extends Error { constructor(erro, mensagem, extra = {}, rc = 1) { super(mensagem); this.erro = erro; this.extra = extra; this.rc = rc; } },
      gravar, gravarSemPlano: () => { throw new Error('não grava sem plano'); }, lerDiarioEstrito: (dir) => diario.ler(dir), contexto: () => c,
      carregarPlano: () => UMA, raizDe: () => a.amb.dir, rodar: rodarProcesso, agora: Date.now, env: a.env('SB'),
    };
    return dono.assumir(deps, ['T1'], {});
  }
  const assumidas = (a) => diario.ler(a.amb.entregas).filter((e) => e.tipo === 'task.assumida');

  test('assumir-releitura-na-trava: outra sessão VIVA assume entre a leitura e o append: a conferência de dentro vê a nova dona e recusa dono_vivo, sem gravar', async () => {
    const a = montar({ plano: UMA });
    const C = a.pai('claude-c');
    a.amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador', dono: { sessao: 'SX', pid: 999999, inicio: 'Mon Jan  1 00:00:00 2024', config: hashDaConta(a.conta) } }]]); // a dona morta
    const tsFuturo = (n) => new Date(Date.now() + n).toISOString();
    // a corrida: C (viva, com processo legível) assume depois de B ter lido a dona morta e ANTES da conferência de dentro: `conferir` roda depois dela
    const gravar = (c2, _plano, tipo, dados, antes) => {
      const r0 = diario.append(a.amb.entregas, 'SC', { ts: tsFuturo(5000), autor: 't@t', sessao: 'SC', agente: 'orquestrador', tipo: 'task.assumida', dados: { task: 'T1', dono: { sessao: 'SC', pid: C.pid, inicio: C.inicio, config: hashDaConta(a.conta) }, prova: 'processo_morto' } });
      assert.ok(r0.ok && r0.gravado === 'evento', JSON.stringify(r0));
      if (antes !== undefined) antes({ ts: tsFuturo(6000), tipo, dados }, diario.ler(c2.dirEntrega));
      const r = diario.append(c2.dirEntrega, c2.sessao, { ts: tsFuturo(6000), autor: 't@t', sessao: c2.sessao, agente: 'orquestrador', tipo, dados });
      return { tipo, ...dados, r };
    };
    const c = { raiz: a.amb.dir, cwd: a.amb.dir, entrega: 'GM-10', dirEntrega: a.amb.entregas, sessao: 'loop', sessaoDoContexto: 'SB' };
    const deps = {
      cwd: a.amb.dir, flags: {}, Falha: class Falha extends Error { constructor(erro, mensagem, extra = {}, rc = 1) { super(mensagem); this.erro = erro; this.extra = extra; this.rc = rc; } },
      gravar, gravarSemPlano: () => { throw new Error('não grava sem plano'); }, lerDiarioEstrito: (dir) => diario.ler(dir), contexto: () => c,
      carregarPlano: () => UMA, raizDe: () => a.amb.dir, rodar: rodarProcesso, agora: Date.now, env: a.env('SB'),
    };
    await assert.rejects(dono.assumir(deps, ['T1'], {}), (e) => { assert.equal(e.erro, 'dono_vivo'); assert.match(e.message, /mudou antes de gravar/); return true; });
    assert.deepEqual(assumidas(a).map((e) => e.dados.dono.sessao), ['SC'], 'só o evento da sessão viva: o desta não foi gravado');
    assert.equal(donaDaTask(diario.ler(a.amb.entregas), 'T1').sessao, 'SC', 'a dona segue a viva');
  });

  test('dois-assumir-ts-invertido: a outra sessão grava com ts MAIOR antes do append desta (fica depois por ordem e já se deu por vencedora): esta não se dá por dona e não devolve nada', async () => {
    const a = montar({ plano: UMA });
    a.amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador', dono: { sessao: 'SX', pid: 999999, inicio: 'Mon Jan  1 00:00:00 2024', config: hashDaConta(a.conta) } }]]);
    const t1 = new Date(Date.now() + 10000).toISOString();
    const t2 = new Date(Date.now() + 20000).toISOString();
    const rival = { sessao: 'SR', pid: null, inicio: null, config: hashDaConta(a.conta) };
    await assert.rejects(
      assumirEmProcesso(a, () => {
        const r = diario.append(a.amb.entregas, 'SR', { ts: t2, autor: 't@t', sessao: 'SR', agente: 'orquestrador', tipo: 'task.assumida', dados: { task: 'T1', dono: rival, prova: 'processo_morto' } });
        assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
      }, { tsDoCandidato: t1 }),
      (e) => { assert.equal(e.erro, 'dono_vivo'); assert.match(e.message, /ao mesmo tempo/); return true; });
    assert.equal(donaDaTask(diario.ler(a.amb.entregas), 'T1').sessao, 'SR', 'a dona por ordem é a rival, a que se deu por vencedora');
    assert.deepEqual(assumidas(a).map((e) => e.dados.dono.sessao).sort(), ['SB', 'SR'], 'nenhum evento a mais: esta não devolve a dona por cima da rival');
  });

  test('dois-assumir-um-ganha: dois processos de verdade juntos: um rc 0 e o outro dono_vivo, e a dona final é a do que ganhou', async () => {
    for (let rodada = 0; rodada < 3; rodada += 1) {
      const a = montar({ plano: UMA });
      const B = a.pai('claude-b');
      const C = a.pai('claude-c');
      ok(await a.cli(B, ['abrir', 'T1'], 'SB'));
      semearSemDono(a.amb);
      // cada um é "explicado" pela lista do outro: a 3ª checagem não os vê como sessão escondida
      a.agentes(a.conta, [VIVA(B.pid, join(a.base, 'longe')), VIVA(C.pid, join(a.base, 'longe'))]);
      const [rb, rc] = await Promise.all([a.cli(B, ['assumir', 'T1'], 'SB'), a.cli(C, ['assumir', 'T1'], 'SC')]);
      const ganhou = [rb, rc].filter((r) => r.rc === 0);
      const perdeu = [rb, rc].filter((r) => r.rc !== 0);
      assert.equal(ganhou.length, 1, `rodada ${rodada}: ${rb.out}${rc.out}`);
      assert.equal(perdeu[0].j.erro, 'dono_vivo', perdeu[0].out);
      const vencedor = rb.rc === 0 ? 'SB' : 'SC';
      assert.equal(donoDe(a.amb).sessao, vencedor, `rodada ${rodada}: a dona final é a que ganhou`);
    }
  });
});

describe('pousar e liberar com a dona (T33)', () => {
  const pousos = (amb) => amb.eventos().filter((e) => e.tipo === 'sessao.pouso');

  test('decisao-4-pousar-ignora-task-de-outra (pousar-ignora-task-de-outra): só a task em voo de outra dona viva (ou sem dona) deixa pousar; minha, minha_de_antes e morta recusam task_em_voo', async () => {
    // outra dona viva: o trabalho dela não está aqui
    {
      const a = montar({ plano: UMA });
      const A = a.pai('claude-a');
      const B = a.pai('claude-b');
      await iniciarComo(a, A, 'SA');
      const r = await a.cli(B, ['pousar'], 'SB');
      assert.equal(r.rc, 0, r.out + r.err);
      assert.equal(pousos(a.amb).length, 1);
    }
    // a dona que não se lê conta como viva: também deixa pousar
    {
      const a = montar({ plano: UMA });
      const B = a.pai('claude-b');
      a.amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador', dono: SEM_PROCESSO('SX') }]]);
      assert.equal((await a.cli(B, ['pousar'], 'SB')).rc, 0);
    }
    // sem dona: assumir é trabalho novo, o pouso não espera
    {
      const a = montar({ plano: UMA });
      const B = a.pai('claude-b');
      semearSemDono(a.amb);
      assert.equal((await a.cli(B, ['pousar'], 'SB')).rc, 0);
    }
    // minha, e a minha depois do /clear: recusa, nada gravado
    {
      const a = montar({ plano: UMA });
      const A = a.pai('claude-a');
      await iniciarComo(a, A, 'SA');
      for (const sessao of ['SA', 'SA2']) {
        const antes = bytesDoDiario(a.amb);
        const r = await a.cli(A, ['pousar'], sessao);
        assert.equal(r.j.erro, 'task_em_voo', `${sessao}: ${r.out}`);
        assert.match(r.j.mensagem, /T1/);
        assert.deepEqual(bytesDoDiario(a.amb), antes);
      }
    }
    // morta: o trabalho é de quem retoma, o pouso espera
    {
      const a = montar({ plano: UMA });
      const A = a.pai('claude-a');
      const B = a.pai('claude-b');
      await iniciarComo(a, A, 'SA');
      await A.matar();
      const r = await a.cli(B, ['pousar'], 'SB');
      assert.equal(r.j.erro, 'task_em_voo', r.out);
      assert.equal(pousos(a.amb).length, 0);
    }
  });

  test('releitura-na-trava-liberar: a órfã cuja dona morta é assumida por outra sessão viva entre a leitura e a gravação: liberar recusa dono_vivo e não grava task.reaberta do dono (r2, classe do MAJOR 1)', async () => {
    const amb = ambiente();
    const config = hashDaConta(novoTmp('conta-qualquer-'));
    const morta = { sessao: 'SX', pid: 999999, inicio: 'Mon Jan  1 00:00:00 2024', config };
    amb.semear([
      ['task.iniciada', { task: 'T1', papel: 'implementador', dono: morta }],
      ['task.reaberta', { task: 'T1', origem: 'retomada' }],
      ['task.iniciada', { task: 'T1', papel: 'implementador', dono: morta }],
    ]);
    const vivo = montar().pai('claude-vivo');
    const base = novoTmp('gm27-t33-lib-');
    const real = spawnSync('sh', ['-c', 'command -v ps'], { encoding: 'utf8' }).stdout.trim();
    const arma = join(base, 'armado');
    const feito = join(base, 'feito');
    const injeta = join(base, 'injeta.mjs');
    writeFileSync(injeta, `import * as d from ${JSON.stringify(new URL('../dist/diario.js', import.meta.url).href)};
const r = d.append(${JSON.stringify(amb.entregas)}, 'SC', { ts: new Date().toISOString(), autor: 't@t', sessao: 'SC', agente: 'orquestrador', tipo: 'task.assumida', dados: ${JSON.stringify({ task: 'T1', dono: { sessao: 'SC', pid: vivo.pid, inicio: vivo.inicio, config }, prova: 'processo_morto' })} });
if (!r.ok) process.exit(3);
`);
    mkdirSync(join(base, 'bin'));
    writeFileSync(join(base, 'bin', 'ps'), `#!/bin/sh
"${real}" "$@"; rc=$?
if [ -e "${arma}" ] && [ ! -e "${feito}" ]; then : > "${feito}"; "${process.execPath}" "${injeta}" >/dev/null 2>&1 || : > "${feito}.falhou"; fi
exit $rc
`, { mode: 0o755 });
    const PATH = process.env.PATH;
    const tipos = () => amb.eventos().filter((e) => e.tipo === 'task.reaberta' && e.dados?.origem === 'dono').length;
    try {
      process.env.PATH = `${join(base, 'bin')}:${PATH}`;
      writeFileSync(arma, '');
      const r = liberarTeto(amb.dir, 'T1', 'SH');
      assert.ok(existsSync(feito) && !existsSync(`${feito}.falhou`), 'a outra sessão gravou no meio do comando');
      assert.equal(r.ok, false, JSON.stringify(r));
      assert.equal(r.erro, 'dono_vivo', JSON.stringify(r));
    } finally { process.env.PATH = PATH; }
    assert.equal(tipos(), 0, 'task.reaberta do dono não foi gravada por cima da dona nova');
    assert.equal(amb.eventos().filter((e) => e.tipo === 'task.assumida').length, 1);
  });

  // GM-32 T39 (muda asserção, troca o `liberar-recusa-dona-ilegivel-ate-a-t39` da T33): a dona SEM processo (pid nulo) de outra conversa agora é o caso do dono (confirmação e `-p`, testados em liberar-teto.test.mjs);
  // sem a leitura do `-p` (chamada sem o resultado do hook) a recusa é sessao_nao_lida, nunca a liberação. O resto da T33 segue: a dona viva com processo legível recusa; sem dona, dona morta e a própria sessão soltam.
  test('liberar-recusa-dona-ilegivel-sem-a-leitura-do-p: a órfã cuja dona vive (processo legível) recusa dono_vivo com o --resume; a sem processo recusa sem a leitura do -p; sem dona, dona morta ou a própria sessão, solta', async () => {
    const orfa = (amb, dona) => amb.semear([
      ['task.iniciada', { task: 'T1', papel: 'implementador', dono: dona }],
      ['task.reaberta', { task: 'T1', origem: 'retomada' }],
      ['task.iniciada', { task: 'T1', papel: 'implementador', dono: dona }],
    ]);
    const semDonaAlguma = (amb) => amb.semear([
      ['task.iniciada', { task: 'T1', papel: 'implementador' }],
      ['task.reaberta', { task: 'T1', origem: 'retomada' }],
      ['task.iniciada', { task: 'T1', papel: 'implementador' }],
    ]);
    const config = hashDaConta(novoTmp('conta-qualquer-'));
    // pid nulo, outra conversa, sem a leitura do -p: recusa e nada gravado; com `{p:false}` solta (o caso do dono)
    {
      const amb = ambiente();
      orfa(amb, SEM_PROCESSO('SX', { config }));
      const antes = bytesDoDiario(amb);
      const r = liberarTeto(amb.dir, 'T1', 'SH');
      assert.equal(r.ok, false);
      assert.equal(r.erro, 'sessao_nao_lida', JSON.stringify(r));
      assert.deepEqual(bytesDoDiario(amb), antes);
      const livre = liberarTeto(amb.dir, 'T1', 'SH', { p: false });
      assert.equal(livre.ok, true, JSON.stringify(livre));
      assert.equal(livre.dona_ilegivel, true);
      assert.equal(livre.orfa, false);
    }
    // dona viva com o processo legível: dono_vivo, e a mensagem manda voltar a ela
    {
      const amb = ambiente();
      const vivo = montar().pai('claude-vivo');
      orfa(amb, { sessao: 'SX', pid: vivo.pid, inicio: vivo.inicio, config });
      const antes = bytesDoDiario(amb);
      const r = liberarTeto(amb.dir, 'T1', 'SH', { p: false });
      assert.equal(r.erro, 'dono_vivo', JSON.stringify(r));
      assert.match(r.mensagem, /claude --resume SX/);
      assert.deepEqual(bytesDoDiario(amb), antes);
    }
    // controles: sem dona, dona morta e a própria sessão soltam
    {
      const amb = ambiente();
      semDonaAlguma(amb);
      assert.equal(liberarTeto(amb.dir, 'T1', 'SH').ok, true, 'sem dona');
    }
    {
      const amb = ambiente();
      orfa(amb, { sessao: 'SX', pid: 999999, inicio: 'Mon Jan  1 00:00:00 2024', config });
      assert.equal(liberarTeto(amb.dir, 'T1', 'SH').ok, true, 'dona morta');
    }
    {
      const amb = ambiente();
      orfa(amb, SEM_PROCESSO('SH', { config }));
      assert.equal(liberarTeto(amb.dir, 'T1', 'SH').ok, true, 'a própria sessão');
    }
  });
});
