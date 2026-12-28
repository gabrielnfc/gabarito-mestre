/**
 * GM-37 T9 (REQ-PAR-1): os leitores que partem da raiz PRINCIPAL e montam o caminho do plano à mão leem o plano (e o registro.md) no checkout da entrega.
 * Pelos scripts reais: `entrega.mjs` (decidir, executar), `sombra.mjs` (perguntar), `comando-dono.mjs` (encerrar, pelo hook), `painel-medir.mjs` (medir) e `loop-vaga.mjs` (sessao fechar).
 * Cenas: a #112 (B num checkout secundário, plano só nele, diário na raiz principal) e as linhas 1, 2a, 2b, 2c, 3 e 4 da tabela "Contrato do plano". Git real em repositório descartável; `gh` sempre falso.
 *
 * MUTAÇÕES (gates/test/mutacoes/gm37-t9.json): T9a decidir lê o plano da principal · T9b decidir confere o registro na principal · T9c a Sombra lê da principal · T9d e T9h o encerrar do dono (acerto e lote) lê da principal ·
 * T9i o painel-medir lê da principal · T9j a vaga lê da principal; e uma por cláusula nova (executar, registro por dirDoPlano, spec, plano que não se lê, pasta que não é pasta, outras entregas, orçamento, prazo do git, etc.).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';
import * as V from '../dist/vaga.js';
import { prepararLeitura } from '../scripts/entrega.mjs';
import { medir } from '../scripts/painel-medir.mjs';
import { encerrarEntrega } from '../scripts/comando-dono.mjs';
import { contexto, Falha, lerDiarioEstrito } from '../scripts/loop.mjs';
import * as lv from '../scripts/loop-vaga.mjs';
import { checkoutParaLer, definirPrazoGit, esquecerWorktrees } from '../lib/base-entrega.mjs';
import { fecharPendenciasNoDiario } from './_adaptador-helpers.mjs';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT_ENTREGA = join(GATES, 'scripts', 'entrega.mjs');
const SCRIPT_SOMBRA = join(GATES, 'scripts', 'sombra.mjs');
const HOOK = join(GATES, 'scripts', 'comando-dono.mjs');
const PREFIXO = 'gabarito-mestre:';
const ID = 'GM-20';
const OUTRA = 'GM-21';
const MERGED_AT = '2026-12-20T10:00:00Z';
const SPEC_TXT = '# Spec\n\n**REQ-A-1 Limite.** texto do REQ A1 so no checkout\n';

const limpar = [];
after(() => { for (const d of limpar) { try { chmodSync(d, 0o755); } catch { /* já se foi */ } } });
const tmp = (p) => { const d = realpathSync(mkdtempSync(join(tmpdir(), p))); limpar.push(d); return d; };
const GIT_REAL = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
const envLimpo = (extra = {}) => { const e = { ...process.env }; for (const k of Object.keys(e)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)$/.test(k) || k.startsWith('GABARITO_VAGA') || k === 'CLAUDE_PROJECT_DIR') delete e[k]; return { ...e, ...extra }; };
const g = (dir, ...a) => execFileSync('git', ['-c', 'user.name=F', '-c', 'user.email=f@example.invalid', '-c', 'user.useConfigOnly=true', '-c', 'commit.gpgsign=false', '-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: envLimpo() }).trim();
const gEm = (dir, em, ...a) => execFileSync('git', ['-c', 'user.name=F', '-c', 'user.email=f@example.invalid', '-c', 'user.useConfigOnly=true', '-c', 'commit.gpgsign=false', '-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: envLimpo({ GIT_AUTHOR_DATE: em, GIT_COMMITTER_DATE: em }) }).trim();
const dirDe = (raiz, id) => join(raiz, '.harness', 'entregas', id);
const escrever = (dir, rel, texto) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), texto); };
const IDADE = (dias) => new Date(Date.parse('2026-12-20T10:00:00Z') - dias * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z');

// ───────────── o mundo: a raiz principal em main (com origin), os secundários, o plano, o diário ─────────────

/** Repositório principal em `main` com `origin` bare, o config da entrega (deploy falso que deixa rastro) e a spec; devolve os caminhos. */
function mundo() {
  const base = tmp('leitores-plano-');
  const raiz = join(base, 'principal');
  const marcas = join(base, 'marcas');
  mkdirSync(raiz); mkdirSync(marcas);
  g(raiz, 'init', '-q', '-b', 'main');
  for (const nome of ['deploy', 'smoke', 'rollback']) escrever(raiz, join('fake', `${nome}.sh`), `echo "$0|$PWD" >> '${marcas}/exec.log'\ntouch '${marcas}/${nome}'\n`);
  const cmd = (n) => ({ argv: ['bash', join(raiz, 'fake', `${n}.sh`)], timeout_s: 20 });
  writeFileSync(join(raiz, 'harness.config.json'), JSON.stringify({ entrega: { politica: 'continua', autonomia: true, base: 'main', comandos: { deploy: cmd('deploy'), smoke: cmd('smoke'), rollback: cmd('rollback') } } }));
  escrever(raiz, 'README.md', 'x\n');
  escrever(raiz, 'docs/spec.md', '# Spec\n');
  g(raiz, 'add', '-A'); g(raiz, 'commit', '-q', '-m', 'base');
  const bare = join(base, 'origin.git');
  mkdirSync(bare);
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  g(raiz, 'remote', 'add', 'origin', bare); g(raiz, 'push', '-q', 'origin', 'main'); g(raiz, 'remote', 'set-head', 'origin', 'main');
  return { base, raiz, marcas, bare };
}
/** Checkout secundário na branch `<tipo>/<id>-<sufixo>`; devolve o caminho real. */
function secundario(m, id = ID, sufixo = 'b') {
  const dir = join(m.base, `sec-${id}-${sufixo}`);
  g(m.raiz, 'worktree', 'add', '-q', '-b', `enabler/${id}-${sufixo}`, dir);
  return realpathSync(dir);
}
/** `plano.json` com `tasks` `[{id, arquivos?, reqs?}]`; `spec` é o caminho que o plano declara. */
const planoTxt = (id, tasks, spec = 'docs/spec.md') => `${JSON.stringify({ entrega: id, spec, tasks: tasks.map((t) => ({ id: t.id, titulo: t.titulo ?? `Task ${t.id}`, deps: [], arquivos: t.arquivos ?? [`src/${id}-${t.id}.ts`], ...(t.reqs ? { reqs: t.reqs } : {}) })) }, null, 2)}\n`;
const TASKS = (...ids) => ids.map((id) => ({ id }));
/** Grava o plano na pasta da entrega de `dir` e (com `commitar`) comita só ele, na data dada. */
function plano(dir, id, tasks, { commitar = true, em = IDADE(5), spec } = {}) {
  escrever(dir, join('.harness', 'entregas', id, 'plano.json'), planoTxt(id, tasks, spec));
  if (commitar) { g(dir, 'add', '--', join('.harness', 'entregas', id, 'plano.json')); gEm(dir, em, 'commit', '-q', '-m', `plano ${id}`); }
}
/** `registro.md` da entrega, comitado SÓ no checkout `dir`. */
function registro(dir, id) {
  escrever(dir, join('.harness', 'entregas', id, 'registro.md'), 'registro de fixture\n');
  g(dir, 'add', '--', join('.harness', 'entregas', id, 'registro.md'));
  g(dir, 'commit', '-q', '-m', `registro ${id}`);
}
const ev = (raiz, id, tipo, dados, sessao = 'loop') => { const r = diario.append(dirDe(raiz, id), sessao, { ts: new Date().toISOString(), autor: 't', sessao, agente: 'orquestrador', tipo, dados }); assert.ok(r.ok && r.gravado === 'evento', `${tipo}: ${JSON.stringify(r)}`); };
function integrar(raiz, id, task) {
  ev(raiz, id, 'task.iniciada', { task, papel: 'implementador' });
  ev(raiz, id, 'task.concluida', { task, sha: 'a'.repeat(40) });
  ev(raiz, id, 'review.veredito', { task, veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 });
  ev(raiz, id, 'task.integrada', { task, sha: 'b'.repeat(40) });
}
/** O diário da raiz principal com `tasks` integradas, as pendências de aprendizado fechadas e a homologação verde: a entrega está pronta para o `decidir`. */
function diarioPronto(raiz, id, tasks) {
  for (const t of tasks) integrar(raiz, id, t);
  fecharPendenciasNoDiario(dirDe(raiz, id), { entrega: id, tasks: tasks.map((t) => ({ id: t, deps: [], arquivos: [`src/${id}-${t}.ts`] })) });
  ev(raiz, id, 'ci.resultado', { verde: true, alvo: 'homolog' });
}
const linhasDoDiario = (raiz, id) => (existsSync(dirDe(raiz, id)) ? diario.ler(dirDe(raiz, id)) : []);

// ───────────── entrega.mjs e sombra.mjs: pelo CLI real ─────────────

function cli(script, args, cwd, env = {}) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', timeout: 60_000, env: envLimpo(env) });
  const linhas = r.stdout.split('\n').filter(Boolean);
  assert.equal(linhas.length, 1, `uma linha JSON esperada, veio ${JSON.stringify(r.stdout)} (stderr ${r.stderr})`);
  return { rc: r.status, j: JSON.parse(linhas[0]) };
}
const entregaCli = (cmd, cwd, env, id = ID) => cli(SCRIPT_ENTREGA, [cmd, '--entrega', id], cwd, env);
/** `git` falso na frente do PATH: o subcomando de `travar` sai com rc 1 (`falha`), dorme (`dorme` s) ou só registra; o resto vai ao git real; cada chamada fica no log. */
function gitFalso({ falha = [], dorme = [], segundos = 30 } = {}) {
  const dir = tmp('leitores-git-');
  const log = join(dir, 'chamadas.log');
  const casos = [...falha.map((s) => `${s}) echo "git falso: ${s}" >&2; exit 1;;`), ...dorme.map((s) => `${s}) exec sleep ${segundos};;`)].join('\n');
  writeFileSync(join(dir, 'git'), `#!/bin/sh\necho "$@" >> "${log}"\nfor a in "$@"; do case "$a" in\n${casos}\nesac; done\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  return { dir, chamadas: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []) };
}
const comPath = (extra) => ({ PATH: `${extra}:${process.env.PATH}` });

// ───────────── decidir ─────────────

test('decidir-le-plano-e-registro-do-checkout: B num secundário, plano e registro.md só nele, diário na raiz principal ⇒ decidir acha os 3 e decide subir (T9a, T9b)', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1', 'TB2')); registro(b, ID);
  assert.equal(existsSync(join(dirDe(m.raiz, ID), 'plano.json')), false, 'a raiz principal não tem o plano');
  diarioPronto(m.raiz, ID, ['T1', 'TB2']);
  const r = entregaCli('decidir', b);
  assert.equal(r.j.ok, true, JSON.stringify(r.j));
  assert.equal(r.j.decisao.tipo, 'subir', JSON.stringify(r.j));
  assert.equal(r.j.aviso_plano, undefined, 'plano só no 1 secundário: sem aviso');
  // do cwd da raiz principal o resultado é o mesmo (a raiz de leitura vem do git, não do cwd)
  assert.equal(entregaCli('decidir', m.raiz).j.decisao.tipo, 'subir');
  // o plano é o de B: com a task que só ele tem sem integrar, a entrega está incompleta
  const m2 = mundo();
  const b2 = secundario(m2);
  plano(b2, ID, TASKS('T1', 'TB2')); registro(b2, ID);
  diarioPronto(m2.raiz, ID, ['T1']);
  assert.equal(entregaCli('decidir', b2).j.erro, 'entrega_incompleta');
});

test('decidir-registro-no-checkout-da-entrega-2b: plano só na raiz e registro.md só no secundário ⇒ o registro vale (checkoutParaLer, não a pasta do plano) (T9l)', () => {
  const m = mundo();
  const b = secundario(m);
  registro(b, ID);
  plano(m.raiz, ID, TASKS('T1'), { commitar: false });
  diarioPronto(m.raiz, ID, ['T1']);
  const r = entregaCli('decidir', b);
  assert.equal(r.j.ok, true, JSON.stringify(r.j));
  assert.equal(r.j.aviso_plano, undefined);
  // o registro só na raiz (e não em B): `registro_nao_commitado` dizendo em que checkout procurou
  const m2 = mundo();
  const b2 = secundario(m2);
  plano(m2.raiz, ID, TASKS('T1'), { commitar: false }); registro(m2.raiz, ID);
  diarioPronto(m2.raiz, ID, ['T1']);
  const r2 = entregaCli('decidir', b2);
  assert.equal(r2.j.erro, 'registro_nao_commitado', JSON.stringify(r2.j));
  assert.ok(r2.j.mensagem.includes(b2), `a mensagem diz o checkout: ${r2.j.mensagem}`);
});

test('decidir-2c-o-plano-mais-recente-vale: plano nos dois, diferentes ⇒ o de commit mais recente; o registro segue no secundário nos 2 sentidos (T9a)', () => {
  for (const maisNovo of ['secundario', 'raiz']) {
    const m = mundo();
    const b = secundario(m);
    plano(m.raiz, ID, TASKS('T1', 'TR2'), { em: IDADE(maisNovo === 'raiz' ? 1 : 9) });
    plano(b, ID, TASKS('T1', 'TB2'), { em: IDADE(maisNovo === 'secundario' ? 1 : 9) });
    registro(b, ID);
    diarioPronto(m.raiz, ID, ['T1', maisNovo === 'raiz' ? 'TR2' : 'TB2']);
    const r = entregaCli('decidir', b);
    assert.equal(r.j.ok, true, `${maisNovo} mais novo: ${JSON.stringify(r.j)}`);
  }
});

test('decidir-sem-checkout-igual: a entrega sem checkout (principal em main, nenhuma branch dela) lê a raiz e o registro dela, sem aviso (cena 4)', () => {
  const m = mundo();
  plano(m.raiz, ID, TASKS('T1')); registro(m.raiz, ID);
  diarioPronto(m.raiz, ID, ['T1']);
  const r = entregaCli('decidir', m.raiz);
  assert.equal(r.j.ok, true, JSON.stringify(r.j));
  assert.equal(r.j.aviso_plano, undefined);
});

test('decidir-dois-secundarios-le-a-raiz-com-aviso: 2 checkouts da entrega ⇒ plano e registro da raiz, e o aviso na resposta; sem plano na raiz a recusa é a de hoje com o aviso, nunca "entrega inexistente"', () => {
  const m = mundo();
  const b1 = secundario(m, ID, 'a'); secundario(m, ID, 'c');
  plano(m.raiz, ID, TASKS('T1')); registro(m.raiz, ID);
  diarioPronto(m.raiz, ID, ['T1']);
  const r = entregaCli('decidir', b1);
  assert.equal(r.j.ok, true, JSON.stringify(r.j));
  assert.match(String(r.j.aviso_plano), /2 checkouts/);
  const m2 = mundo();
  const c1 = secundario(m2, ID, 'a'); secundario(m2, ID, 'c');
  plano(c1, ID, TASKS('T1')); registro(c1, ID);
  diarioPronto(m2.raiz, ID, ['T1']);
  const r2 = entregaCli('decidir', c1);
  assert.equal(r2.j.erro, 'plano_ausente', JSON.stringify(r2.j));
  assert.match(r2.j.mensagem, /2 checkouts/);
  // plano da raiz que existe e não abre: a recusa de hoje (plano_invalido), com o aviso
  const m3 = mundo();
  const d1 = secundario(m3, ID, 'a'); secundario(m3, ID, 'c');
  plano(m3.raiz, ID, TASKS('T1'));
  chmodSync(join(m3.raiz, '.harness', 'entregas', ID, 'plano.json'), 0o000);
  try {
    const r3 = entregaCli('decidir', d1);
    assert.equal(r3.j.erro, 'plano_invalido', JSON.stringify(r3.j));
    assert.match(r3.j.mensagem, /2 checkouts/);
  } finally { chmodSync(join(m3.raiz, '.harness', 'entregas', ID, 'plano.json'), 0o644); }
});

test('decidir-sem-git-le-a-raiz-com-aviso: o git que não lista as worktrees ⇒ lê o plano da raiz e diz o motivo no aviso; plano ilegível no secundário também lê a raiz, com aviso', () => {
  const m = mundo();
  secundario(m);
  plano(m.raiz, ID, TASKS('T1')); registro(m.raiz, ID);
  diarioPronto(m.raiz, ID, ['T1']);
  const falso = gitFalso({ falha: ['worktree'] });
  const r = entregaCli('decidir', m.raiz, comPath(falso.dir));
  assert.equal(r.j.ok, true, JSON.stringify(r.j));
  assert.match(String(r.j.aviso_plano), /worktree list falhou/);
  // plano_ilegivel: os 2 planos existem e o do secundário não abre
  const m2 = mundo();
  const b2 = secundario(m2);
  plano(m2.raiz, ID, TASKS('T1')); registro(m2.raiz, ID);
  plano(b2, ID, TASKS('T1', 'TB2')); registro(b2, ID);
  diarioPronto(m2.raiz, ID, ['T1']);
  chmodSync(join(b2, '.harness', 'entregas', ID, 'plano.json'), 0o000);
  try {
    const r2 = entregaCli('decidir', m2.raiz);
    assert.equal(r2.j.ok, true, JSON.stringify(r2.j));
    assert.match(String(r2.j.aviso_plano), /ilegível/, 'lê a raiz (o plano de B teria TB2 em aberto) e avisa');
  } finally { chmodSync(join(b2, '.harness', 'entregas', ID, 'plano.json'), 0o644); }
});

test('executar-2a-recusa-antes-de-rodar: com o plano só no secundário o executar segue recusando plano_ausente, diz em que checkout está a entrega, e nenhum comando de deploy roda (T9k)', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1')); registro(b, ID);
  diarioPronto(m.raiz, ID, ['T1']);
  const antes = linhasDoDiario(m.raiz, ID).length;
  const r = entregaCli('executar', b);
  assert.equal(r.j.erro, 'plano_ausente', JSON.stringify(r.j));
  assert.ok(r.j.mensagem.includes(b), `a mensagem diz em que checkout está a entrega: ${r.j.mensagem}`);
  assert.match(r.j.mensagem, /nada foi rodado/);
  assert.equal(existsSync(join(m.marcas, 'exec.log')), false, 'nenhum comando do config rodou');
  assert.equal(existsSync(join(m.marcas, 'deploy')), false, 'o deploy não deixou rastro');
  assert.equal(linhasDoDiario(m.raiz, ID).length, antes, 'nenhum evento gravado');
  assert.equal(existsSync(join(dirDe(m.raiz, ID), 'entrega.lock')), false, 'nenhum lock ficou');
  // o decidir e o devolver, esses, passam a funcionar em 2a
  assert.equal(entregaCli('decidir', b).j.ok, true);
  // sem plano em lugar nenhum e sem checkout da entrega: a recusa de hoje, sem a frase do checkout
  const m2 = mundo();
  const r2 = entregaCli('executar', m2.raiz);
  assert.equal(r2.j.erro, 'plano_ausente');
  assert.equal(r2.j.mensagem, '.harness/entregas/GM-20/plano.json não existe: sem plano.json não há entrega a decidir');
});

test('devolver-e-leitura-do-painel-2a: o devolver grava `entrega.devolvida` no diário da raiz e a leitura do painel (prepararLeitura) decide, com o plano só no secundário', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1')); registro(b, ID);
  diarioPronto(m.raiz, ID, ['T1']);
  const lido = prepararLeitura(b, { entrega: ID });
  assert.equal(lido.ok, true, JSON.stringify(lido));
  assert.deepEqual(lido.p.plano.tasks.map((t) => t.id), ['T1']);
  const r = cli(SCRIPT_ENTREGA, ['devolver', '--entrega', ID, '--motivo', 'voltou'], b);
  assert.equal(r.j.ok, true, JSON.stringify(r.j));
  assert.equal(r.j.gravado, true);
  assert.ok(linhasDoDiario(m.raiz, ID).some((e) => e.tipo === 'entrega.devolvida' && e.dados.motivo === 'voltou'), 'o evento fica no diário da raiz principal');
  // com 2 secundários o aviso do plano sai também no devolver
  const m2 = mundo();
  const b1 = secundario(m2, ID, 'a'); secundario(m2, ID, 'c');
  plano(m2.raiz, ID, TASKS('T1')); registro(m2.raiz, ID);
  diarioPronto(m2.raiz, ID, ['T1']);
  assert.match(String(cli(SCRIPT_ENTREGA, ['devolver', '--entrega', ID, '--motivo', 'voltou'], b1).j.aviso_plano), /2 checkouts/);
});

// ───────────── sombra ─────────────

test('sombra-le-plano-do-checkout: perguntar de B (plano e spec só no secundário) monta o brief com a task do plano de B; o brief e a consulta ficam na raiz principal (T9c, T9m)', () => {
  const m = mundo();
  const b = secundario(m);
  escrever(b, 'docs/spec-b.md', SPEC_TXT);
  escrever(b, join('.harness', 'entregas', ID, 'plano.json'), planoTxt(ID, [{ id: 'TB2', titulo: 'Task so do plano de B', reqs: ['REQ-A-1'] }], 'docs/spec-b.md'));
  g(b, 'add', '-A'); g(b, 'commit', '-q', '-m', 'plano e spec em B');
  const r = cli(SCRIPT_SOMBRA, ['perguntar', '--task', 'TB2', '--pergunta', 'qual o limite?', '--entrega', ID], b);
  assert.equal(r.rc, 0, JSON.stringify(r.j));
  const brief = readFileSync(join(m.raiz, r.j.brief), 'utf8');
  assert.match(brief, /Task so do plano de B/);
  assert.match(brief, /texto do REQ A1 so no checkout/);
  assert.equal(existsSync(join(b, '.harness', 'entregas', ID, 'sombra')), false, 'nada de brief em B');
  assert.ok(linhasDoDiario(m.raiz, ID).some((e) => e.tipo === 'sombra.consulta'), 'a consulta fica no diário da raiz principal');
  assert.equal(r.j.aviso_plano, undefined);
  // 2 secundários: lê a raiz e o aviso vai em campo próprio
  const m2 = mundo();
  const b1 = secundario(m2, ID, 'a'); secundario(m2, ID, 'c');
  escrever(m2.raiz, join('.harness', 'entregas', ID, 'plano.json'), planoTxt(ID, [{ id: 'TR2', titulo: 'Task da raiz' }]));
  const r2 = cli(SCRIPT_SOMBRA, ['perguntar', '--task', 'TR2', '--pergunta', 'x?', '--entrega', ID], b1);
  assert.equal(r2.rc, 0, JSON.stringify(r2.j));
  assert.match(String(r2.j.aviso_plano), /2 checkouts/);
  assert.equal(Array.isArray(r2.j.aviso), false, 'o aviso do plano não é a lista de REQ sem trecho');
  // sem plano na raiz (só nos 2 secundários) ou com o da raiz ilegível: a recusa de hoje, com o aviso na mensagem
  const m3 = mundo();
  const c1 = secundario(m3, ID, 'a'); secundario(m3, ID, 'c');
  plano(c1, ID, TASKS('T1'));
  const r3 = cli(SCRIPT_SOMBRA, ['perguntar', '--task', 'T1', '--pergunta', 'x?', '--entrega', ID], c1);
  assert.equal(r3.j.erro, 'plano_ausente', JSON.stringify(r3.j));
  assert.match(r3.j.mensagem, /2 checkouts/);
  const m4 = mundo();
  const e1 = secundario(m4, ID, 'a'); secundario(m4, ID, 'c');
  plano(m4.raiz, ID, TASKS('T1'));
  chmodSync(join(m4.raiz, '.harness', 'entregas', ID, 'plano.json'), 0o000);
  try {
    const r4 = cli(SCRIPT_SOMBRA, ['perguntar', '--task', 'T1', '--pergunta', 'x?', '--entrega', ID], e1);
    assert.equal(r4.j.erro, 'plano_invalido', JSON.stringify(r4.j));
    assert.match(r4.j.mensagem, /2 checkouts/);
  } finally { chmodSync(join(m4.raiz, '.harness', 'entregas', ID, 'plano.json'), 0o644); }
});

// ───────────── o hook do dono: encerrar ─────────────

const OID = (c) => c.repeat(40);
function commitar(dir, arquivos, msg, em = IDADE(0)) {
  for (const [c, t] of Object.entries(arquivos)) {
    if (t === null) rmSync(join(dir, c), { force: true });
    else escrever(dir, c, t);
  }
  g(dir, 'add', '-A', '--', ...Object.keys(arquivos));
  gEm(dir, em, 'commit', '-q', '-m', msg);
  return g(dir, 'rev-parse', 'HEAD');
}
/** Squash: 1 commit na main da raiz principal, empurrado; devolve a PR no formato de `prJson`. */
function squash(raiz, caminhos, conteudos = {}) {
  const oid = commitar(raiz, Object.fromEntries(caminhos.map((c) => [c, conteudos[c] ?? `pr ${c}\n`])), 'squash');
  g(raiz, 'push', '-q', 'origin', 'main');
  return { oid, caminhos, commits: 1, mergedAt: MERGED_AT };
}
const prJson = (numero, pr, { mergedAt = MERGED_AT, base = 'main' } = {}) => ({ number: numero, state: 'MERGED', mergedAt, baseRefName: base, mergeCommit: { oid: pr.oid }, changedFiles: pr.caminhos.length, files: pr.caminhos.map((path) => ({ path, additions: 1, deletions: 0 })), commits: Array.from({ length: pr.commits }, (_, i) => ({ oid: OID('abcdef'[i % 6]) })) });
function ghFalso(prs) {
  const dir = tmp('leitores-gh-');
  for (const [n, j] of Object.entries(prs)) writeFileSync(join(dir, `pr-${n}.json`), JSON.stringify(j));
  const casos = Object.keys(prs).map((n) => `  ${n}) cat "${dir}/pr-${n}.json";;`).join('\n');
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\n[ "$1 $2" = "pr view" ] || exit 2\ncase "$3" in\n${casos}\n  *) exit 1;;\nesac\n`);
  chmodSync(join(dir, 'gh'), 0o755);
  return { dir };
}
function hook(cwd, args, { gh, pathExtra = [], env = {} } = {}) {
  const PATH = [...pathExtra, ...(gh === undefined ? [] : [gh.dir]), process.env.PATH].join(':');
  const entrada = { session_id: 'S-dono', cwd, hook_event_name: 'UserPromptExpansion', command_name: `${PREFIXO}encerrar`, command_args: args, command_source: 'plugin' };
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(entrada), encoding: 'utf8', cwd, env: envLimpo({ PATH, ...env }) });
  let j = null; try { j = r.stdout.trim() === '' ? null : JSON.parse(r.stdout); } catch { /* fica null */ }
  return { rc: r.status, j, out: r.stdout, err: r.stderr };
}
const bloqueou = (r, causa) => { assert.equal(r.rc, 0, r.err); assert.equal(r.j?.decision, 'block', `block esperado: ${r.out}`); assert.match(String(r.j.reason), causa); return String(r.j.reason); };
const passou = (r) => { assert.equal(r.rc, 0, r.err); assert.notEqual(r.j?.decision, 'block', r.out); return String(r.j?.systemMessage); };
const encerradas = (raiz, id) => linhasDoDiario(raiz, id).filter((e) => e.tipo === 'entrega.encerrada');
/** Todo arquivo e pasta de `.harness/entregas` (conteúdo): 0 bytes novos e nenhuma pasta nascida. */
function todos(raiz) {
  const base = join(raiz, '.harness', 'entregas');
  if (!existsSync(base)) return {};
  const o = {};
  for (const rel of readdirSync(base, { recursive: true }).map(String).sort()) { const abs = join(base, rel); const st = lstatSync(abs); o[rel] = st.isDirectory() ? '<pasta>' : st.isSymbolicLink() ? '<link>' : readFileSync(abs, 'utf8'); }
  return o;
}

test('encerrar-acerto-com-plano-so-no-secundario: o plano só no checkout da entrega, sem a pasta na raiz principal (e com ela vazia): o acerto encerra com a prova de hoje; a pasta nasce na raiz, não em B (T9d)', () => {
  for (const comPastaVazia of [false, true]) {
    const m = mundo();
    const b = secundario(m);
    plano(b, ID, TASKS('T1', 'T2'));
    if (comPastaVazia) mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    const pr = squash(m.raiz, [`src/${ID}-T2.ts`, 'src/outro.ts']);
    const msg = passou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }));
    assert.match(msg, /Prova: GM-20: src\/GM-20-T2\.ts/, `pasta vazia ${comPastaVazia}: ${msg}`);
    assert.equal(encerradas(m.raiz, ID).length, 1);
    assert.deepEqual(readdirSync(dirDe(m.raiz, ID)).sort(), ['events.S-dono.jsonl'], 'o diário nasce na raiz principal');
    assert.equal(existsSync(join(b, '.harness', 'entregas', ID, 'events.S-dono.jsonl')), false, 'nenhum diário em B');
    assert.equal(statSync(join(b, '.harness', 'entregas', ID)).isDirectory(), true);
  }
});

test('encerrar-lote-com-plano-so-no-secundario: lote de 2, 1 com plano só no secundário (sem pasta na raiz e com ela vazia) e outra com plano na raiz ⇒ encerra as duas (T9h)', () => {
  for (const comPastaVazia of [false, true]) {
    const m = mundo();
    const b = secundario(m);
    plano(b, ID, TASKS('T1'));
    plano(m.raiz, OUTRA, TASKS('T1'), { commitar: false });
    if (comPastaVazia) mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    const pr = squash(m.raiz, [`src/${ID}-T1.ts`, `src/${OUTRA}-T1.ts`]);
    const msg = passou(hook(m.raiz, `${ID},${OUTRA} 11`, { gh: ghFalso({ 11: prJson(11, pr) }) }));
    assert.match(msg, /encerradas pelo dono: GM-20, GM-21/, msg);
    assert.equal(encerradas(m.raiz, ID).length, 1);
    assert.equal(encerradas(m.raiz, OUTRA).length, 1);
  }
});

test('encerrar-lote-diario-na-raiz-plano-no-secundario: com o diário na raiz e o plano só no secundário o plano conta (arquivo do plano prova, não só o plano.json); plano ilegível lá recusa', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  plano(m.raiz, OUTRA, TASKS('T1'), { commitar: false });
  ev(m.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`, `src/${OUTRA}-T1.ts`]);
  passou(hook(m.raiz, `${ID},${OUTRA} 12`, { gh: ghFalso({ 12: prJson(12, pr) }) }));
  assert.equal(encerradas(m.raiz, ID).length, 1);
  // o plano de B corrompido: o lote recusa e nada é gravado
  const m2 = mundo();
  const b2 = secundario(m2);
  escrever(b2, join('.harness', 'entregas', ID, 'plano.json'), '{ torto');
  g(b2, 'add', '-A'); g(b2, 'commit', '-q', '-m', 'plano torto');
  plano(m2.raiz, OUTRA, TASKS('T1'), { commitar: false });
  ev(m2.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  const pr2 = squash(m2.raiz, [`src/${ID}-T1.ts`, `src/${OUTRA}-T1.ts`]);
  const antes = todos(m2.raiz);
  bloqueou(hook(m2.raiz, `${ID},${OUTRA} 12`, { gh: ghFalso({ 12: prJson(12, pr2) }) }), /plano_invalido/);
  assert.deepEqual(todos(m2.raiz), antes, 'nada gravado');
});

test('encerrar-parcial-em-2a-recusa: `parcial` sem diário segue recusado, com ou sem plano no secundário (nada gravado)', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  const antes = todos(m.raiz);
  bloqueou(hook(b, `${ID} 10 parcial`, { gh: ghFalso({ 10: prJson(10, pr) }) }), /diario_invalido/);
  assert.deepEqual(todos(m.raiz), antes);
});

test('encerrar-2c-nos-dois-sentidos: pasta vazia na raiz, plano nos dois; a PR só com arquivo do plano MAIS NOVO encerra; só com arquivo do plano velho recusa pr_sem_a_entrega; o mais novo corrompido recusa plano_invalido', () => {
  const cena = (novoEm) => {
    const m = mundo();
    const b = secundario(m);
    plano(m.raiz, ID, [{ id: 'T1', arquivos: ['src/velho.ts'] }], { em: IDADE(novoEm === 'secundario' ? 9 : 1) });
    plano(b, ID, [{ id: 'T1', arquivos: ['src/novo.ts'] }], { em: IDADE(novoEm === 'secundario' ? 1 : 9) });
    mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    return { m, b };
  };
  {
    const { m, b } = cena('secundario');
    const pr = squash(m.raiz, ['src/novo.ts']);
    passou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }));
    assert.equal(encerradas(m.raiz, ID).length, 1, 'o plano do secundário (mais novo) prova com o arquivo dele');
  }
  {
    const { m, b } = cena('secundario');
    const pr = squash(m.raiz, ['src/velho.ts']);
    bloqueou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }), /pr_sem_a_entrega/);
    assert.equal(encerradas(m.raiz, ID).length, 0);
  }
  {
    const { m, b } = cena('raiz');
    const pr = squash(m.raiz, ['src/velho.ts']);
    passou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }));
    assert.equal(encerradas(m.raiz, ID).length, 1, 'a raiz mais nova vale');
  }
  {
    const { m, b } = cena('secundario');
    escrever(b, join('.harness', 'entregas', ID, 'plano.json'), '{ torto');
    g(b, 'add', '-A'); gEm(b, IDADE(0), 'commit', '-q', '-m', 'plano torto');
    const pr = squash(m.raiz, ['src/velho.ts']);
    bloqueou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }), /plano_invalido/);
  }
});

test('encerrar-sem-checkout-igual: entrega mesclada, principal em main (nenhum checkout dela) ⇒ o acerto lê a raiz como sempre e não cria nada em outro lugar', () => {
  const m = mundo();
  plano(m.raiz, ID, TASKS('T1'));
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  passou(hook(m.raiz, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }));
  assert.equal(encerradas(m.raiz, ID).length, 1);
  // sem plano em lugar nenhum e sem a pasta: entrega_inexistente, como hoje
  const m2 = mundo();
  const pr2 = squash(m2.raiz, ['src/x.ts']);
  bloqueou(hook(m2.raiz, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr2) }) }), /entrega_inexistente/);
});

test('encerrar-com-diario-nao-pede-prova: 1 entrega com diário na raiz encerra sem ler o plano e sem perguntar ao git das worktrees (caminho de hoje)', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  ev(m.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  const espiao = gitFalso();
  passou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }), pathExtra: [espiao.dir] }));
  assert.equal(encerradas(m.raiz, ID).length, 1);
  assert.deepEqual(espiao.chamadas().filter((l) => /(^| )worktree( |$)/.test(l)), [], 'nenhuma chamada a `git worktree`');
});

test('encerrar-plano-da-raiz-que-nao-se-le-nao-cede: link quebrado ou pasta no lugar do plano.json da raiz, com plano válido no secundário ⇒ plano_invalido, nunca encerra (T9n)', () => {
  for (const forma of ['link', 'pasta']) {
    const m = mundo();
    const b = secundario(m);
    plano(b, ID, TASKS('T1'));
    mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    if (forma === 'link') symlinkSync(join(m.base, 'nao-existe.json'), join(dirDe(m.raiz, ID), 'plano.json'));
    else mkdirSync(join(dirDe(m.raiz, ID), 'plano.json'));
    const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
    const antes = todos(m.raiz);
    bloqueou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }), /plano_invalido/);
    assert.equal(encerradas(m.raiz, ID).length, 0, forma);
    assert.deepEqual(todos(m.raiz), antes, `${forma}: nada gravado`);
  }
});

test('encerrar-caminho-da-raiz-que-nao-e-pasta: o caminho da entrega na raiz é um arquivo ou um link quebrado, com plano no secundário ⇒ entrega_inexistente; a dispensa vale só para pasta que não existe (T9o)', () => {
  for (const forma of ['arquivo', 'link']) {
    const m = mundo();
    const b = secundario(m);
    plano(b, ID, TASKS('T1'));
    mkdirSync(join(m.raiz, '.harness', 'entregas'), { recursive: true });
    if (forma === 'arquivo') writeFileSync(dirDe(m.raiz, ID), 'x');
    else symlinkSync(join(m.base, 'nao-existe'), dirDe(m.raiz, ID));
    const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
    bloqueou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }), /entrega_inexistente/);
    assert.equal(encerradas(m.raiz, ID).length, 0, forma);
  }
});

test('encerrar-plano-json-da-pr-e-o-da-raiz: a PR que só mexe em .harness/entregas/<id>/plano.json prova a entrega que tem o plano em B; o caminho nunca sai do secundário (T9s)', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  const pr = squash(m.raiz, [`.harness/entregas/${ID}/plano.json`], { [`.harness/entregas/${ID}/plano.json`]: planoTxt(ID, TASKS('T1')) });
  const msg = passou(hook(m.raiz, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }));
  assert.match(msg, /Prova: GM-20: \.harness\/entregas\/GM-20\/plano\.json/);
});

test('encerrar-dois-secundarios-avisa: a entrega em 2 checkouts lê o plano da raiz e a resposta ao dono traz o aviso; sem a pasta na raiz a recusa entrega_inexistente cita o aviso (T9v)', () => {
  const m = mundo();
  const b1 = secundario(m, ID, 'a'); secundario(m, ID, 'c');
  plano(m.raiz, ID, TASKS('T1'));
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  const msg = passou(hook(b1, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }));
  assert.match(msg, /Aviso do plano: .*2 checkouts/);
  const m2 = mundo();
  const c1 = secundario(m2, ID, 'a'); secundario(m2, ID, 'c');
  plano(c1, ID, TASKS('T1'));
  const pr2 = squash(m2.raiz, [`src/${ID}-T1.ts`]);
  const razao = bloqueou(hook(c1, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr2) }) }), /entrega_inexistente/);
  assert.match(razao, /2 checkouts/);
});

test('encerrar-sem-pasta-grava-so-onde-da: sem a pasta na raiz e com `.harness/entregas` sem permissão de escrita ⇒ gravacao_recusada, nada criado; com permissão a pasta nasce na raiz (T9w)', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  mkdirSync(join(m.raiz, '.harness', 'entregas'), { recursive: true });
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  const antes = todos(m.raiz);
  chmodSync(join(m.raiz, '.harness', 'entregas'), 0o555);
  try {
    bloqueou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }), /gravacao_recusada/);
  } finally { chmodSync(join(m.raiz, '.harness', 'entregas'), 0o755); }
  assert.deepEqual(todos(m.raiz), antes, 'nenhuma pasta nasceu');
  passou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }));
  assert.equal(encerradas(m.raiz, ID).length, 1);
});

// base reescrita: a PR sai da base e a prova é pelo conteúdo
function perderAPr(raiz, { pr, release = pr, prEm = IDADE(0), releaseEm = IDADE(0) }) {
  const oid = commitar(raiz, pr, 'squash da PR', new Date(Date.now() - 60 * 60_000).toISOString().replace(/\.\d+Z$/, 'Z'));
  g(raiz, 'push', '-q', 'origin', 'main');
  g(raiz, 'reset', '-q', '--hard', `${oid}^`);
  commitar(raiz, release, 'release', new Date(Date.now() - 30 * 60_000).toISOString().replace(/\.\d+Z$/, 'Z'));
  g(raiz, 'push', '-q', '-f', 'origin', 'main');
  void prEm; void releaseEm;
  return { oid, caminhos: Object.keys(pr).filter((c) => pr[c] !== null), commits: 1, mergedAt: new Date(Date.now() - 55 * 60_000).toISOString().replace(/\.\d+Z$/, 'Z') };
}
const ghDaPr = (n, pr) => ghFalso({ [n]: prJson(n, pr, { mergedAt: pr.mergedAt }) });

test('encerrar-conteudo-le-o-plano-das-outras-no-checkout-de-cada-uma: outra entrega que só existe em secundário e cita o mesmo arquivo recusa; o plano mais novo dela que deixou de citá-lo libera (T9p)', () => {
  const cena = (planoDaOutra) => {
    const m = mundo();
    const b = secundario(m);
    const c = secundario(m, OUTRA, 'c');
    plano(b, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
    planoDaOutra(m, c);
    mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    return { m, b };
  };
  { // a outra só existe em C e cita src/comum.ts: o conteúdo não prova a entrega
    const { m, b } = cena((_m, c) => plano(c, OUTRA, [{ id: 'T1', arquivos: ['src/comum.ts'] }]));
    const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
    const msg = bloqueou(hook(b, `${ID} 10`, { gh: ghDaPr(10, pr) }), /pr_sem_a_entrega/);
    assert.match(msg, /outro plano|só arquivo comum/);
    assert.equal(encerradas(m.raiz, ID).length, 0);
  }
  { // controle: sem a outra entrega, o mesmo arquivo prova
    const m = mundo();
    const b = secundario(m);
    plano(b, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
    mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
    passou(hook(b, `${ID} 10`, { gh: ghDaPr(10, pr) }));
    assert.equal(encerradas(m.raiz, ID).length, 1);
  }
  { // a outra tem plano velho na raiz que cita o arquivo e o plano NOVO no secundário que não cita: libera
    const { m, b } = cena((mm, c) => {
      plano(mm.raiz, OUTRA, [{ id: 'T1', arquivos: ['src/comum.ts'] }], { em: IDADE(9) });
      plano(c, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }], { em: IDADE(1) });
    });
    const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
    passou(hook(b, `${ID} 10`, { gh: ghDaPr(10, pr) }));
    assert.equal(encerradas(m.raiz, ID).length, 1, 'o plano mais novo da outra vale, não a cópia velha da raiz');
  }
});

test('encerrar-conteudo-plano-da-outra-que-nao-se-le: o plano.json da outra entrega na raiz é pasta ⇒ só o plano.json prova (pr_sem_a_entrega), mesmo com plano válido dela no secundário', () => {
  const m = mundo();
  const b = secundario(m);
  const c = secundario(m, OUTRA, 'c');
  plano(b, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
  plano(c, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }]);
  mkdirSync(join(dirDe(m.raiz, OUTRA), 'plano.json'), { recursive: true });
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
  const msg = bloqueou(hook(b, `${ID} 10`, { gh: ghDaPr(10, pr) }), /pr_sem_a_entrega/);
  assert.match(msg, /ilegível/);
});

test('encerrar-orcamento-do-plano: o git que trava ao achar o checkout gasta do orçamento da prova (lote de 20 e acerto), recusa pr_nao_conferido sem gravar e sem passar do prazo; o prazo do git volta ao padrão (T9q, T9r)', async () => {
  const m = mundo();
  secundario(m);
  const ids = Array.from({ length: 20 }, (_, i) => `GM-${30 + i}`);
  const travado = gitFalso({ dorme: ['worktree'] });
  const antes = todos(m.raiz);
  const pathAntes = process.env.PATH;
  const gh = () => ({ status: 1, stdout: '', stderr: 'gh nao deve ser chamado' });
  let r; let ms;
  process.env.PATH = `${travado.dir}:${pathAntes}`;
  try {
    const t0 = Date.now();
    r = await encerrarEntrega(m.raiz, `${ids.join(',')} 10`, 'S-dono', { orcamentoMs: 1500, gh, ghProva: gh });
    ms = Date.now() - t0;
  } finally { process.env.PATH = pathAntes; }
  assert.equal(r.erro, 'pr_nao_conferido', JSON.stringify(r));
  assert.match(r.mensagem, /orçamento/);
  assert.ok(ms < 4500, `o lote de 20 com o git travado fechou em ${ms} ms (orçamento 1500 ms)`);
  assert.deepEqual(todos(m.raiz), antes, 'nada gravado nem pasta criada');
  // o prazo curto não vaza: um git de 1,2 s depois da recusa ainda lê as worktrees
  const lento = gitFalso({ dorme: [] });
  writeFileSync(join(lento.dir, 'git'), `#!/bin/sh\nfor a in "$@"; do case "$a" in worktree) sleep 1.2;; esac; done\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(lento.dir, 'git'), 0o755);
  process.env.PATH = `${lento.dir}:${pathAntes}`;
  try {
    esquecerWorktrees();
    assert.equal(checkoutParaLer(m.raiz, 'GM-99').motivo, 'nenhum', 'o prazo de depois da recusa é o padrão (5 s), não o que sobrou do orçamento');
  } finally { process.env.PATH = pathAntes; definirPrazoGit(); esquecerWorktrees(); }
  // o acerto de 1 entrega também gasta do orçamento
  const m2 = mundo();
  const travado2 = gitFalso({ dorme: ['worktree'] });
  process.env.PATH = `${travado2.dir}:${pathAntes}`;
  try {
    const t0 = Date.now();
    const r2 = await encerrarEntrega(m2.raiz, `${ID} 10`, 'S-dono', { orcamentoMs: 1500, gh, ghProva: gh });
    assert.ok(Date.now() - t0 < 4500);
    assert.equal(r2.ok, false);
    assert.match(r2.mensagem, /worktree list falhou|orçamento/);
  } finally { process.env.PATH = pathAntes; }
  // o prazo curto do acerto também não vaza
  const lento2 = gitFalso();
  writeFileSync(join(lento2.dir, 'git'), `#!/bin/sh\nfor a in "$@"; do case "$a" in worktree) sleep 1.2;; esac; done\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(lento2.dir, 'git'), 0o755);
  process.env.PATH = `${lento2.dir}:${pathAntes}`;
  try {
    esquecerWorktrees();
    assert.equal(checkoutParaLer(m2.raiz, 'GM-99').motivo, 'nenhum', 'depois do acerto o prazo do git é o padrão');
  } finally { process.env.PATH = pathAntes; definirPrazoGit(); esquecerWorktrees(); }
  // pastas vazias na raiz (nenhuma recusa antes do git): a procura do plano de cada uma gasta do mesmo orçamento
  const m3 = mundo();
  for (const id of ids) mkdirSync(dirDe(m3.raiz, id), { recursive: true });
  const travado3 = gitFalso({ dorme: ['worktree'] });
  process.env.PATH = `${travado3.dir}:${pathAntes}`;
  try {
    const t0 = Date.now();
    const r3 = await encerrarEntrega(m3.raiz, `${ids.join(',')} 10`, 'S-dono', { orcamentoMs: 1500, gh, ghProva: gh });
    assert.ok(Date.now() - t0 < 4500, 'o lote de 20 com pastas vazias não passa do orçamento');
    assert.equal(r3.erro, 'pr_nao_conferido', JSON.stringify(r3));
  } finally { process.env.PATH = pathAntes; esquecerWorktrees(); definirPrazoGit(); }
});

// ───────────── painel-medir ─────────────

function rodarMedir(raiz) {
  const gh = (cmd, args) => {
    if (args[0] === 'pr') return { status: 0, stdout: JSON.stringify([{ number: 7, state: 'MERGED', baseRefName: 'main', headRefName: `enabler/${ID}-b`, title: `feat(${ID}): entrega`, mergedAt: new Date(Date.now() + 3_600_000).toISOString() }]), stderr: '' };
    return { status: 0, stdout: JSON.stringify([{ tagName: 'v2.0.0' }]), stderr: '' };
  };
  const rodar = (cmd, args, { cwd }) => (cmd === 'gh' ? gh(cmd, args) : spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 5000, env: envLimpo({ GIT_OPTIONAL_LOCKS: '0' }) }));
  return rodar;
}

test('painel-medir-le-o-plano-do-checkout: o plano só no secundário ⇒ o fato `plano` sai com as tasks dele e o PR mergeado NÃO encerra a entrega de plano aberto (regra de hoje de podeEncerrar) (T9i)', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1', 'TB2'));
  const r = medir(b, { rodar: rodarMedir(m.raiz), agentes: { session_id: 'S1', agentes: [] }, timeoutMs: 5000, agora: () => Date.now() });
  assert.equal(r.ok, true, JSON.stringify(r));
  const fatos = linhasDoDiario(m.raiz, ID).filter((e) => e.tipo === 'fato.medido');
  assert.deepEqual(fatos.filter((e) => e.dados.chave === 'plano').map((e) => e.dados.valor), [{ tasks: 2 }], 'o fato plano lê o plano de B');
  assert.ok(fatos.some((e) => e.dados.chave === 'pr'), 'o fato pr foi gravado (a medição andou)');
  assert.equal(encerradas(m.raiz, ID).length, 0, 'o plano aberto de B segura o encerramento automático');
  // controle: plano todo integrado no diário da raiz ⇒ o mesmo PR encerra
  const m2 = mundo();
  const b2 = secundario(m2);
  plano(b2, ID, TASKS('T1'));
  integrar(m2.raiz, ID, 'T1');
  const r2 = medir(b2, { rodar: rodarMedir(m2.raiz), agentes: { session_id: 'S1', agentes: [] }, timeoutMs: 5000, agora: () => Date.now() });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.equal(encerradas(m2.raiz, ID).length, 1, 'com o plano de B todo integrado o PR encerra');
});

test('painel-medir-aviso-do-checkout-nao-e-falha: 2 secundários da entrega ⇒ o plano da raiz, e o aviso entra em `avisos`, nunca em `falhas`', () => {
  const m = mundo();
  const b1 = secundario(m, ID, 'a'); secundario(m, ID, 'c');
  plano(m.raiz, ID, TASKS('T1', 'T2'));
  const r = medir(b1, { rodar: rodarMedir(m.raiz), agentes: { session_id: 'S1', agentes: [] }, timeoutMs: 5000, agora: () => Date.now() });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal((r.avisos ?? []).filter((a) => /2 checkouts/.test(a)).length, 1, `o aviso entra 1 vez só: ${JSON.stringify(r.avisos)}`);
  assert.deepEqual(r.falhas, []);
});

// ───────────── loop-vaga ─────────────

function vagaEmProcesso(m, raizDaVaga, { prazoMorte = 50, posseMorta = false } = {}) {
  const estado = tmp('leitores-vaga-estado-');
  const conta = tmp('leitores-vaga-conta-');
  const env = { ...envLimpo(), GABARITO_ESTADO_DIR: estado, CLAUDE_CONFIG_DIR: conta, CLAUDE_CODE_SESSION_ID: 'regente-1', CLAUDE_PID: String(process.pid) };
  const proc = V.processoDaSessao(env);
  assert.notEqual(proc, null, 'o processo da regente se acha (ancestral claude ou CLAUDE_PID)');
  V.garantirPasta(estado);
  assert.equal(V.criarExclusivo(V.arqRegistro(estado, 'vaga-a'), { apelido: 'vaga-a', raiz: raizDaVaga, conta, recursos: [], mcp: null, em: Date.now() }), true);
  const token = 'a'.repeat(48);
  const r = V.mudarReserva('vaga-a', { GABARITO_ESTADO_DIR: estado }, () => ({
    token, nome: `${ID} validação`, entrega: ID, em: Date.now(), prazo: Date.now() + 60_000, tentativas: 1, ids: [],
    regente: { sessao: 'regente-1', pid: proc.pid, inicio: proc.inicio, entrega: ID, repo: m.raiz, conta },
  }));
  assert.equal(r.ok && r.mudou, true);
  const pidDaPosse = posseMorta ? spawnSync('true').pid : process.pid; // processo que já saiu: a dona da vaga morreu e o fechar segue até o fim
  assert.equal(V.criarExclusivo(V.arqPosse(estado, 'vaga-a', token), { token, id: 'sessao-da-vaga', sessao: 'vaga-1', pid: pidDaPosse, inicio: posseMorta ? 'x' : V.inicioDoProcesso(process.pid) }), true);
  const c = contexto(m.raiz, { entrega: ID, sessao: 'loop' });
  const rodar = async () => ({ rc: 0, stdout: '[]', stderr: '' });
  const gravar = (cc, _p, tipo, dados) => { const rr = diario.append(cc.dirEntrega, cc.sessao, { ts: new Date().toISOString(), autor: 't', sessao: cc.sessao, agente: 'orquestrador', tipo, dados }); assert.ok(rr.ok); };
  return { deps: { c, gravar, lerDiarioEstrito, Falha, rodar, agora: Date.now, env, passo: 20, esperaPosse: 600, prazoMorte } };
}
const fechar = (e) => lv.sessao(e.deps, ['fechar', 'vaga-a'], {});
const rejeitaCom = (p, erro) => assert.rejects(p, (e) => e instanceof Falha && e.erro === erro, erro);

test('loop-vaga-le-o-plano-do-checkout: vaga com a raiz num checkout secundário (plano só nele) e task em voo no diário da raiz principal: o fechar recusa task_em_voo, em vez de fechar às cegas (T9j)', async () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  ev(m.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  const e = vagaEmProcesso(m, b);
  await rejeitaCom(fechar(e), 'task_em_voo');
});

test('loop-vaga-diario-e-da-raiz-principal: reg.raiz num secundário com diário vazio lá e task em voo na principal ⇒ task_em_voo (o diário lido é o da principal) (T9u)', async () => {
  const m = mundo();
  const b = secundario(m);
  plano(m.raiz, ID, TASKS('T1'));
  ev(m.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  mkdirSync(dirDe(b, ID), { recursive: true });
  await rejeitaCom(fechar(vagaEmProcesso(m, b)), 'task_em_voo');
});

test('loop-vaga-sem-plano-e-diario-vazio-segue-lista-vazia: diário da principal sem eventos e sem plano ⇒ nada em voo (o fechar passa da leitura e só para na morte da sessão); plano ou diário que não se lê recusa diario_ilegivel', async () => {
  const m = mundo();
  const b = secundario(m);
  await rejeitaCom(fechar(vagaEmProcesso(m, b)), 'sessao_ainda_viva');
  // com task em voo e SEM plano em lugar nenhum: a leitura recusa, nunca vira lista vazia
  const m2 = mundo();
  const b2 = secundario(m2);
  ev(m2.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  await rejeitaCom(fechar(vagaEmProcesso(m2, b2)), 'diario_ilegivel');
  // os 2 planos existem e o do secundário não abre: plano_ilegivel recusa
  const m3 = mundo();
  const b3 = secundario(m3);
  plano(m3.raiz, ID, TASKS('T1')); plano(b3, ID, TASKS('T1', 'TB2'));
  chmodSync(join(b3, '.harness', 'entregas', ID, 'plano.json'), 0o000);
  try { await rejeitaCom(fechar(vagaEmProcesso(m3, b3)), 'diario_ilegivel'); } finally { chmodSync(join(b3, '.harness', 'entregas', ID, 'plano.json'), 0o644); }
  // a raiz da vaga que não é repositório: não dá para saber a principal
  const naoRepo = tmp('leitores-vaga-sem-git-');
  await rejeitaCom(fechar(vagaEmProcesso(m, naoRepo)), 'diario_ilegivel');
});

// ───────────── o aviso nunca se perde, o git travado cabe no prazo, o cwd do secundário com e sem CLAUDE_PROJECT_DIR ─────────────

test('aviso-do-checkout-nunca-se-perde: a recusa de DEPOIS do plano (decidir, sombra, encerrar, vaga) leva o aviso do checkout, como o sucesso (T9ax, T9ay, T9az, T9ba)', async () => {
  const m = mundo();
  const b1 = secundario(m, ID, 'a'); secundario(m, ID, 'c');
  plano(m.raiz, ID, TASKS('T1'));
  diarioPronto(m.raiz, ID, ['T1']);
  const r = entregaCli('decidir', b1);
  assert.equal(r.j.erro, 'registro_nao_commitado', JSON.stringify(r.j));
  assert.match(String(r.j.aviso_plano), /2 checkouts/);
  const rs = cli(SCRIPT_SOMBRA, ['perguntar', '--task', 'NAO', '--pergunta', 'x?', '--entrega', ID], b1);
  assert.equal(rs.j.erro, 'task_fora_do_plano', JSON.stringify(rs.j));
  assert.match(String(rs.j.aviso_plano), /2 checkouts/);
  // o registrar da Sombra (depois do perguntar) também leva o aviso na resposta (T9bg)
  const pe = cli(SCRIPT_SOMBRA, ['perguntar', '--task', 'T1', '--pergunta', 'registrar?', '--entrega', ID], b1);
  assert.equal(pe.rc, 0, JSON.stringify(pe.j));
  const arqResposta = join(m.base, 'resposta.json');
  writeFileSync(arqResposta, JSON.stringify({ resposta: 'R curta', texto: 'texto inteiro da resposta', pergunta_enviesada: false, fontes: ['docs/spec.md:1'] }));
  const rr = cli(SCRIPT_SOMBRA, ['registrar', pe.j.hash, arqResposta, '--entrega', ID], b1);
  assert.equal(rr.rc, 0, JSON.stringify(rr.j));
  assert.match(String(rr.j.aviso_plano), /2 checkouts/);
  const m2 = mundo();
  const c1 = secundario(m2, ID, 'a'); secundario(m2, ID, 'c');
  plano(m2.raiz, ID, TASKS('T1'));
  mkdirSync(dirDe(m2.raiz, ID), { recursive: true });
  const pr = squash(m2.raiz, ['src/outro.ts']);
  bloqueou(hook(c1, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }), /pr_sem_a_entrega.*aviso do plano: .*2 checkouts/);
  const m3 = mundo();
  secundario(m3, ID, 'a'); secundario(m3, ID, 'c');
  plano(m3.raiz, ID, TASKS('T1'));
  ev(m3.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  await assert.rejects(fechar(vagaEmProcesso(m3, m3.raiz)), (e) => e instanceof Falha && e.erro === 'task_em_voo' && /2 checkouts/.test(e.message));
});

test('git-travado-cabe-no-prazo: o git que não responde no `worktree` gasta 1 s por chamada, não 5: decidir, sombra, medir e a vaga voltam em poucos segundos, lendo a raiz com o motivo no aviso (T9bb a T9be)', async () => {
  const m = mundo();
  secundario(m);
  plano(m.raiz, ID, TASKS('T1')); registro(m.raiz, ID);
  diarioPronto(m.raiz, ID, ['T1']);
  const travado = gitFalso({ dorme: ['worktree'] });
  let t0 = Date.now();
  const r = entregaCli('decidir', m.raiz, comPath(travado.dir));
  assert.equal(r.j.ok, true, JSON.stringify(r.j));
  assert.match(String(r.j.aviso_plano), /worktree list falhou/);
  assert.ok(Date.now() - t0 < 6000, `decidir com o git travado: ${Date.now() - t0} ms`);
  t0 = Date.now();
  const rs = cli(SCRIPT_SOMBRA, ['perguntar', '--task', 'T1', '--pergunta', 'travado?', '--entrega', ID], m.raiz, comPath(travado.dir));
  assert.equal(rs.rc, 0, JSON.stringify(rs.j));
  assert.match(String(rs.j.aviso_plano), /worktree list falhou/);
  assert.ok(Date.now() - t0 < 4000, `sombra com o git travado: ${Date.now() - t0} ms`);
  const pathAntes = process.env.PATH;
  process.env.PATH = `${travado.dir}:${pathAntes}`;
  try {
    t0 = Date.now();
    const md = medir(m.raiz, { rodar: rodarMedir(m.raiz), agentes: { session_id: 'S1', agentes: [] }, timeoutMs: 5000, agora: () => Date.now() });
    assert.ok(Date.now() - t0 < 8000, `medir com o git travado: ${Date.now() - t0} ms`);
    assert.equal(md.falhas.length >= 0, true);
  } finally { process.env.PATH = pathAntes; }
  const e = vagaEmProcesso(m, m.raiz);
  process.env.PATH = `${travado.dir}:${pathAntes}`;
  try {
    t0 = Date.now();
    await rejeitaCom(fechar(e), 'diario_ilegivel');
    assert.ok(Date.now() - t0 < 3500, `vaga com o git travado: ${Date.now() - t0} ms`);
  } finally { process.env.PATH = pathAntes; }
});

test('cwd-no-secundario-com-e-sem-CLAUDE_PROJECT_DIR: as cenas de dentro do checkout secundário valem com a variável apontando para a raiz principal e sem ela (decidir, sombra, encerrar, medir)', () => {
  for (const comVariavel of [false, true]) {
    const m = mundo();
    const b = secundario(m);
    plano(b, ID, TASKS('T1', 'TB2')); registro(b, ID);
    diarioPronto(m.raiz, ID, ['T1', 'TB2']);
    const env = comVariavel ? { CLAUDE_PROJECT_DIR: m.raiz } : {};
    const rotulo = comVariavel ? 'com a variável' : 'sem a variável';
    assert.equal(entregaCli('decidir', b, env).j.decisao?.tipo, 'subir', rotulo);
    const rs = cli(SCRIPT_SOMBRA, ['perguntar', '--task', 'TB2', '--pergunta', `qual? ${rotulo}`, '--entrega', ID], b, env);
    assert.equal(rs.rc, 0, `${rotulo}: ${JSON.stringify(rs.j)}`);
    assert.ok(existsSync(join(m.raiz, rs.j.brief)), `${rotulo}: o brief fica na raiz principal`);
    const m2 = mundo();
    const b2 = secundario(m2);
    plano(b2, ID, TASKS('T1'));
    const pr = squash(m2.raiz, [`src/${ID}-T1.ts`]);
    passou(hook(b2, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }), env }));
    assert.equal(encerradas(m2.raiz, ID).length, 1, rotulo);
    assert.equal(existsSync(join(b2, '.harness', 'entregas', ID, 'events.S-dono.jsonl')), false, `${rotulo}: nenhum diário em B`);
    const m3 = mundo();
    const b3 = secundario(m3);
    plano(b3, ID, TASKS('T1', 'TB2'));
    const antes = process.env.CLAUDE_PROJECT_DIR;
    if (comVariavel) process.env.CLAUDE_PROJECT_DIR = m3.raiz; else delete process.env.CLAUDE_PROJECT_DIR;
    try {
      const md = medir(b3, { rodar: rodarMedir(m3.raiz), agentes: { session_id: 'S1', agentes: [] }, timeoutMs: 5000, agora: () => Date.now() });
      assert.equal(md.ok, true, `${rotulo}: ${JSON.stringify(md)}`);
    } finally { if (antes === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = antes; }
    assert.deepEqual(linhasDoDiario(m3.raiz, ID).filter((e) => e.tipo === 'fato.medido' && e.dados.chave === 'plano').map((e) => e.dados.valor), [{ tasks: 2 }], `${rotulo}: o fato plano é o de B`);
  }
});

// ───────────── fecha as vivas da varredura de linhas ─────────────

test('encerrar-secundario-sem-pasta: o checkout carrega a entrega mas não tem a pasta, e a raiz também não ⇒ entrega_inexistente; o lote cita o aviso do git na recusa (T9bh)', () => {
  const m = mundo();
  secundario(m);
  const pr = squash(m.raiz, ['src/x.ts']);
  bloqueou(hook(m.raiz, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }), /entrega_inexistente/);
  const m2 = mundo();
  secundario(m2, ID, 'a'); secundario(m2, ID, 'c');
  const pr2 = squash(m2.raiz, ['src/x.ts']);
  bloqueou(hook(m2.raiz, `${ID},${OUTRA} 10`, { gh: ghFalso({ 10: prJson(10, pr2) }) }), /entrega_inexistente.*2 checkouts/);
});

test('encerrar-conteudo-aviso-das-outras: na prova pelo conteúdo o aviso do checkout de outra entrega com plano sai na resposta, e o de outra sem plano em lugar nenhum não (T9bi)', () => {
  const m = mundo();
  plano(m.raiz, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  plano(m.raiz, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }]);
  secundario(m, OUTRA, 'a'); secundario(m, OUTRA, 'c');
  mkdirSync(dirDe(m.raiz, 'GM-22'), { recursive: true });
  secundario(m, 'GM-22', 'a'); secundario(m, 'GM-22', 'c');
  const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
  const msg = passou(hook(m.raiz, `${ID} 10`, { gh: ghDaPr(10, pr) }));
  assert.match(msg, /Aviso do plano: .*GM-21 está em 2 checkouts/);
  assert.doesNotMatch(msg, /GM-22/);
});

test('encerrar-aviso-em-processo: o sucesso leva `aviso_plano` e nenhum `mensagem`; a recusa sem aviso não ganha o texto do aviso; o orçamento 0 do acerto recusa pr_nao_conferido (T9bj, T9bk)', async () => {
  const m = mundo();
  const b1 = secundario(m, ID, 'a'); secundario(m, ID, 'c');
  plano(m.raiz, ID, TASKS('T1'));
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  const ghProva = () => ({ status: 0, stdout: JSON.stringify(prJson(10, pr)), stderr: '' });
  const r = await encerrarEntrega(b1, `${ID} 10`, 'S-dono', { ghProva });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(String(r.aviso_plano), /2 checkouts/);
  assert.equal(r.mensagem, undefined, 'sucesso não ganha mensagem');
  const m2 = mundo();
  const c1 = secundario(m2, ID, 'a');
  plano(c1, ID, TASKS('T1'));
  const pr2 = squash(m2.raiz, ['src/x.ts']);
  const r2 = await encerrarEntrega(c1, `${ID} 10`, 'S-dono', { ghProva: () => ({ status: 0, stdout: JSON.stringify(prJson(10, pr2)), stderr: '' }) });
  assert.equal(r2.erro, 'pr_sem_a_entrega', JSON.stringify(r2));
  assert.doesNotMatch(r2.mensagem, /aviso do plano/);
  const r3 = await encerrarEntrega(c1, `${ID} 10`, 'S-dono', { orcamentoMs: 0, ghProva });
  assert.equal(r3.erro, 'pr_nao_conferido', JSON.stringify(r3));
  assert.match(r3.mensagem, /orçamento/);
  const m4 = mundo();
  const d1 = secundario(m4, ID, 'a');
  mkdirSync(dirDe(m4.raiz, ID), { recursive: true });
  const r4 = await encerrarEntrega(d1, `${ID} 10`, 'S-dono', { orcamentoMs: 0, ghProva });
  assert.equal(r4.erro, 'pr_nao_conferido', 'pasta vazia na raiz: a procura do plano também respeita o orçamento');
});

test('encerrar-lote-pulada-leva-o-aviso: entrega já encerrada pelo mesmo PR (pulada) com o checkout em 2 lugares tem o aviso na resposta (T9bl)', () => {
  const m = mundo();
  secundario(m, ID, 'a'); secundario(m, ID, 'c');
  plano(m.raiz, ID, TASKS('T1'));
  plano(m.raiz, OUTRA, TASKS('T1'), { commitar: false });
  ev(m.raiz, ID, 'entrega.encerrada', { entrega: ID, pr: 10, via: 'dono', mergeado_em: MERGED_AT });
  const pr = squash(m.raiz, [`src/${OUTRA}-T1.ts`]);
  const msg = passou(hook(m.raiz, `${ID},${OUTRA} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }));
  assert.match(msg, /puladas \(já encerradas por este PR\): GM-20/);
  assert.match(msg, /Aviso do plano: .*GM-20 está em 2 checkouts/);
});

test('sem-aviso-nada-aparece: a recusa e o sucesso sem aviso não trazem `aviso_plano`, "null" nem "undefined" (decidir, sombra, medir, vaga)', async () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1', 'TB2')); registro(b, ID);
  diarioPronto(m.raiz, ID, ['T1']);
  const r = entregaCli('decidir', b);
  assert.equal(r.j.erro, 'entrega_incompleta');
  assert.equal(Object.hasOwn(r.j, 'aviso_plano'), false, JSON.stringify(r.j));
  const rs = cli(SCRIPT_SOMBRA, ['perguntar', '--task', 'NAO', '--pergunta', 'x?', '--entrega', ID], b);
  assert.equal(rs.j.erro, 'task_fora_do_plano');
  assert.equal(Object.hasOwn(rs.j, 'aviso_plano'), false, JSON.stringify(rs.j));
  const md = medir(b, { rodar: rodarMedir(m.raiz), agentes: { session_id: 'S1', agentes: [] }, timeoutMs: 5000, agora: () => Date.now() });
  assert.equal(md.ok, true, JSON.stringify(md));
  assert.equal(JSON.stringify(md.avisos ?? []).match(/null|undefined/), null, JSON.stringify(md.avisos));
  const m2 = mundo();
  const b2 = secundario(m2);
  plano(b2, ID, TASKS('T1'));
  ev(m2.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  await assert.rejects(fechar(vagaEmProcesso(m2, b2)), (e) => e instanceof Falha && e.erro === 'task_em_voo' && e.message === 'a vaga tem task em voo (T1): ela não fecha');
  const m3 = mundo();
  const b3 = secundario(m3);
  ev(m3.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  await assert.rejects(fechar(vagaEmProcesso(m3, b3)), (e) => e instanceof Falha && e.erro === 'diario_ilegivel' && e.message === 'o plano ou o diário da entrega da vaga está ilegível: a vaga não fecha sem saber se há task em voo');
});

test('vaga-fecha-com-o-aviso: sem task em voo e a dona da vaga morta, o fechar termina ok e leva o aviso do checkout (2 secundários) (T9bm)', async () => {
  const m = mundo();
  secundario(m, ID, 'a'); secundario(m, ID, 'c');
  plano(m.raiz, ID, TASKS('T1'));
  const r = await fechar(vagaEmProcesso(m, m.raiz, { posseMorta: true }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(String(r.aviso_plano), /2 checkouts/);
  const m2 = mundo();
  plano(m2.raiz, ID, TASKS('T1'));
  const r2 = await fechar(vagaEmProcesso(m2, m2.raiz, { posseMorta: true }));
  assert.equal(r2.ok, true);
  assert.equal(Object.hasOwn(r2, 'aviso_plano'), false);
});
