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
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';
import * as V from '../dist/vaga.js';
import { prepararLeitura } from '../scripts/entrega.mjs';
import { medir } from '../scripts/painel-medir.mjs';
import { encerrarEntrega, LIMITES_DA_PROVA, PRAZO_COMANDO_MS, RESERVA_DA_PROVA_MS, RESERVA_DE_GRAVAR_MS } from '../scripts/comando-dono.mjs';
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
/** Checkout secundário em HEAD solto (uma rebase parada, por exemplo): o `HEAD` dele não diz uma branch, e a procura por arquivo não decide sem o git. */
function solto(m, sufixo = 's') {
  const dir = join(m.base, `solto-${sufixo}`);
  g(m.raiz, 'worktree', 'add', '-q', '--detach', dir);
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
/** `git` falso que dorme `segundos` antes de CADA chamada e a registra; o resto vai ao git real. `chamadas()` = o log, 1 linha por chamada. */
function gitComAtraso(segundos, { soEm = '*' } = {}) {
  const dir = tmp('leitores-git-atraso-');
  const log = join(dir, 'chamadas.log');
  writeFileSync(join(dir, 'git'), `#!/bin/sh\necho "$@" >> "${log}"\ncase "$*" in ${soEm}) sleep ${segundos};; esac\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  return { dir, chamadas: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []) };
}
/**
 * `git` falso que trava no `worktree` e registra cada chamada; quando o prazo o mata (SIGTERM), grava quantos décimos de segundo viveu. `mortes()` = esses números:
 * é o PRAZO que o módulo passou ao git (10 ≈ 1 s; o padrão do módulo, 5 s, o deixaria viver até o fim, 15), lido em contagem de passos e não em relógio de parede. Sem prazo, ele sai sozinho depois de `maximo` décimos.
 */
function gitTravadoContado(maximo = 15) {
  const dir = tmp('leitores-git-travado-');
  const log = join(dir, 'chamadas.log');
  const mortes = join(dir, 'mortes.log');
  writeFileSync(join(dir, 'git'), `#!/bin/sh\necho "$@" >> "${log}"\nfor a in "$@"; do case "$a" in\nworktree)\n  n=0\n  trap 'echo $n >> "${mortes}"; exit 143' TERM\n  while [ "$n" -lt ${maximo} ]; do sleep 0.1 & wait $!; n=$((n+1)); done\n  echo $n >> "${mortes}"; exit 1;;\nesac; done\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  const linhas = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean) : []);
  return { dir, chamadas: () => linhas(log), mortes: () => linhas(mortes).map(Number) };
}
/** Prova que o git travado foi usado (0 usos é prova vazia) e que cada vez que ele foi morto o prazo era o curto (≤ ~2 s), e não os 5 s do padrão do módulo. */
function provaPrazoCurto(travado, { usosMax = Infinity } = {}) {
  const m = travado.mortes();
  assert.ok(m.length >= 1, `o git travado foi usado ${m.length} vez(es)`);
  assert.ok(m.length <= usosMax, `o git travado foi usado ${m.length} vezes (máximo ${usosMax})`);
  for (const passos of m) assert.ok(passos <= 12, `o prazo recebido pelo git foi de ~${passos / 10} s (o curto é 1 s; sem prazo ele sai sozinho em 1,5 s)`);
}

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

test('decidir-registro-no-checkout-da-entrega-2b: plano só na raiz e registro.md só no secundário ⇒ o registro vale (checkoutParaLer, não a pasta do plano) (T9l, T9ar)', () => {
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

test('decidir-2c-o-plano-mais-recente-vale: plano nos dois, diferentes ⇒ o de commit mais recente; o registro segue no secundário nos 2 sentidos (T9e)', () => {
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

test('decidir-dois-secundarios-le-a-raiz-com-aviso: 2 checkouts da entrega ⇒ plano e registro da raiz, e o aviso na resposta; sem plano na raiz a recusa é a de hoje com o aviso, nunca "entrega inexistente" (T9k, T9m, T9as, T9at)', () => {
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

test('executar-2a-recusa-antes-de-rodar: com o plano só no secundário o executar segue recusando plano_ausente, diz em que checkout está a entrega, e nenhum comando de deploy roda (T9f, T9g)', () => {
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

test('devolver-e-leitura-do-painel-2a: o devolver grava `entrega.devolvida` no diário da raiz e a leitura do painel (prepararLeitura) decide, com o plano só no secundário (T9n)', () => {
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

test('sombra-le-plano-do-checkout: perguntar de B (plano e spec só no secundário) monta o brief com a task do plano de B; o brief e a consulta ficam na raiz principal (T9au, T9av, T9c, T9o, T9p)', () => {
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
  // corta em 10 s, como o hook real (hooks.json): o que passa do corte volta com rc nulo e derruba a cena
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(entrada), encoding: 'utf8', cwd, env: envLimpo({ PATH, ...env }), timeout: 10_000, killSignal: 'SIGKILL' });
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

test('encerrar-acerto-com-plano-so-no-secundario: o plano só no checkout da entrega, sem a pasta na raiz principal (e com ela vazia): o acerto encerra com a prova de hoje; a pasta nasce na raiz, não em B (T9d, T9q, T9r)', () => {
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

test('encerrar-lote-com-plano-so-no-secundario: lote de 2, 1 com plano só no secundário (sem pasta na raiz e com ela vazia) e outra com plano na raiz ⇒ encerra as duas', () => {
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

test('encerrar-lote-diario-na-raiz-plano-no-secundario: com o diário na raiz e o plano só no secundário o plano conta (arquivo do plano prova, não só o plano.json); plano ilegível lá recusa (T9h)', () => {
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

test('encerrar-parcial-em-2a-recusa: `parcial` sem diário segue recusado, com ou sem plano no secundário (nada gravado) (T9ai)', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  const antes = todos(m.raiz);
  bloqueou(hook(b, `${ID} 10 parcial`, { gh: ghFalso({ 10: prJson(10, pr) }) }), /diario_invalido/);
  assert.deepEqual(todos(m.raiz), antes);
});

test('encerrar-2c-a-raiz-vale: plano.json nos dois checkouts, diferentes, em qualquer ordem de data ⇒ o da RAIZ prova (como na 2.9.0) e a procura do checkout não roda; plano da raiz que não se lê recusa plano_invalido (T9dd)', () => {
  for (const novoEm of ['secundario', 'raiz']) {
    const cena = () => {
      const m = mundo();
      const b = secundario(m);
      plano(m.raiz, ID, [{ id: 'T1', arquivos: ['src/da-raiz.ts'] }], { em: IDADE(novoEm === 'secundario' ? 9 : 1) });
      plano(b, ID, [{ id: 'T1', arquivos: ['src/do-secundario.ts'] }], { em: IDADE(novoEm === 'secundario' ? 1 : 9) });
      mkdirSync(dirDe(m.raiz, ID), { recursive: true });
      return { m, b };
    };
    { // o arquivo do plano da raiz prova, e nenhum git de procura roda
      const { m, b } = cena();
      const pr = squash(m.raiz, ['src/da-raiz.ts']);
      const git = gitComAtraso(0);
      passou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }), pathExtra: [git.dir] }));
      assert.equal(encerradas(m.raiz, ID).length, 1, `o plano da raiz prova (secundário ${novoEm === 'secundario' ? 'mais novo' : 'mais velho'})`);
      assert.deepEqual(chamadasDaProcura(git), [], 'plano na raiz: nenhuma chamada da procura');
    }
    { // o arquivo que só o plano do secundário cita não prova
      const { m, b } = cena();
      const pr = squash(m.raiz, ['src/do-secundario.ts']);
      bloqueou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }), /pr_sem_a_entrega/);
      assert.equal(encerradas(m.raiz, ID).length, 0);
    }
  }
  { // plano da raiz torto, o do secundário válido e mais novo: recusa, não cede (como na 2.9.0)
    const m = mundo();
    const b = secundario(m);
    escrever(m.raiz, join('.harness', 'entregas', ID, 'plano.json'), '{ torto');
    plano(b, ID, TASKS('T1'), { em: IDADE(1) });
    const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
    const git = gitComAtraso(0);
    bloqueou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }), pathExtra: [git.dir] }), /plano_invalido/);
    assert.deepEqual(chamadasDaProcura(git), []);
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

test('encerrar-com-diario-nao-pede-prova: 1 entrega com diário na raiz encerra sem ler o plano e sem perguntar ao git das worktrees (caminho de hoje) (T9ah)', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  ev(m.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  const espiao = gitFalso();
  passou(hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }), pathExtra: [espiao.dir] }));
  assert.equal(encerradas(m.raiz, ID).length, 1);
  assert.deepEqual(espiao.chamadas().filter((l) => /(^| )worktree( |$)/.test(l)), [], 'nenhuma chamada a `git worktree`');
  assert.equal(contarVerbo(espiao, 'for-each-ref'), 0, `a 2.9.0 não lê o config neste caminho e a procura também não: ${espiao.chamadas().join(' | ')}`);
});

test('encerrar-plano-da-raiz-que-nao-se-le-nao-cede: link quebrado ou pasta no lugar do plano.json da raiz, com plano válido no secundário ⇒ plano_invalido, nunca encerra (T9s)', () => {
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

test('encerrar-caminho-da-raiz-que-nao-e-pasta: o caminho da entrega na raiz é um arquivo ou um link quebrado, com plano no secundário ⇒ entrega_inexistente; a dispensa vale só para pasta que não existe (T9t, T9u)', () => {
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

test('encerrar-plano-json-da-pr-e-o-da-raiz: a PR que só mexe em .harness/entregas/<id>/plano.json prova a entrega que tem o plano em B; o caminho nunca sai do secundário (T9ac)', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  const pr = squash(m.raiz, [`.harness/entregas/${ID}/plano.json`], { [`.harness/entregas/${ID}/plano.json`]: planoTxt(ID, TASKS('T1')) });
  const msg = passou(hook(m.raiz, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }));
  assert.match(msg, /Prova: GM-20: \.harness\/entregas\/GM-20\/plano\.json/);
});

test('encerrar-dois-secundarios-avisa: a entrega em 2 checkouts com plano na raiz lê o da raiz, sem procura e sem aviso; sem a pasta na raiz a recusa entrega_inexistente cita o aviso (T9ag)', () => {
  const m = mundo();
  const b1 = secundario(m, ID, 'a'); secundario(m, ID, 'c');
  plano(m.raiz, ID, TASKS('T1'));
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  const git = gitComAtraso(0);
  const msg = passou(hook(b1, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }), pathExtra: [git.dir] }));
  assert.doesNotMatch(msg, /Aviso do plano/, 'plano na raiz: a procura não roda, nenhum aviso do checkout');
  assert.deepEqual(chamadasDaProcura(git), []);
  const m2 = mundo();
  const c1 = secundario(m2, ID, 'a'); secundario(m2, ID, 'c');
  plano(c1, ID, TASKS('T1'));
  const pr2 = squash(m2.raiz, [`src/${ID}-T1.ts`]);
  const razao = bloqueou(hook(c1, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr2) }) }), /entrega_inexistente/);
  assert.match(razao, /2 checkouts/);
});

test('encerrar-sem-pasta-grava-so-onde-da: sem a pasta na raiz e com `.harness/entregas` sem permissão de escrita ⇒ gravacao_recusada, nada criado; com permissão a pasta nasce na raiz (T9ad, T9ae)', () => {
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
/**
 * O `encerrar` em processo, com o relógio parado e a prova (gh e git) injetada: o resultado no formato do `hook` (para `bloqueou` e `passou`), sem o corte de 10 s do hook real e
 * sem que o atraso do git do PATH gaste o prazo: a prova pelo conteúdo faz mais de 10 chamadas de git, e a 2.9.0 mesma recusa com 0,5 s por chamada.
 */
async function emProcesso(cwd, args, pr, { gitDir } = {}) {
  const numero = Number(args.split(' ')[1]);
  const pathAntes = process.env.PATH;
  if (gitDir !== undefined) process.env.PATH = `${gitDir}:${pathAntes}`;
  let r;
  try { r = await encerrarEntrega(cwd, args, 'S-dono', {
    agora: () => 1_000_000,
    ghProva: () => ({ status: 0, stdout: JSON.stringify(prJson(numero, pr, { mergedAt: pr.mergedAt })), stderr: '' }),
    git: (a, c) => spawnSync(GIT_REAL, a, { cwd: c, encoding: 'utf8', timeout: 20_000, maxBuffer: 8 * 1024 * 1024 }),
  }); } finally { process.env.PATH = pathAntes; esquecerWorktrees(); definirPrazoGit(); }
  return { rc: 0, j: r.ok ? { systemMessage: JSON.stringify(r) } : { decision: 'block', reason: `${r.erro}: ${r.mensagem}` }, out: JSON.stringify(r), err: '' };
}

test('encerrar-conteudo-le-o-plano-das-outras-no-checkout-de-cada-uma: outra entrega que só existe em secundário e cita o mesmo arquivo recusa; a outra com plano na raiz vale pelo da raiz (limite da emenda 6), e a que não tem plano na raiz vale pelo do checkout (T9v, T9w, T9bi2)', async () => {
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
    const msg = bloqueou(await emProcesso(b, `${ID} 10`, pr), /pr_sem_a_entrega/);
    assert.match(msg, /outro plano|só arquivo comum/);
    assert.equal(encerradas(m.raiz, ID).length, 0);
  }
  { // controle: sem a outra entrega, o mesmo arquivo prova
    const m = mundo();
    const b = secundario(m);
    plano(b, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
    mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
    passou(await emProcesso(b, `${ID} 10`, pr));
    assert.equal(encerradas(m.raiz, ID).length, 1);
  }
  { // a outra tem plano velho na raiz que cita o arquivo e o plano NOVO no secundário que não cita: vale o da raiz (limite declarado da emenda 6), sem procura dela
    const { m, b } = cena((mm, c) => {
      plano(mm.raiz, OUTRA, [{ id: 'T1', arquivos: ['src/comum.ts'] }], { em: IDADE(9) });
      plano(c, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }], { em: IDADE(1) });
    });
    const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
    const msg = bloqueou(await emProcesso(b, `${ID} 10`, pr), /pr_sem_a_entrega/);
    assert.match(msg, /outro plano|só arquivo comum/);
    assert.equal(encerradas(m.raiz, ID).length, 0, 'o plano da raiz da outra vale, mesmo velho');
  }
  { // a outra só existe em C (sem plano na raiz) e o plano de C não cita o arquivo: o nome sai do registro do git (arquivo), o plano de C libera
    const { m, b } = cena((_m, c) => plano(c, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }]));
    const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
    passou(await emProcesso(b, `${ID} 10`, pr));
    assert.equal(encerradas(m.raiz, ID).length, 1);
  }
});

test('encerrar-conteudo-plano-da-outra-que-nao-se-le: o plano.json da outra entrega na raiz é pasta ⇒ só o plano.json prova (pr_sem_a_entrega), mesmo com plano válido dela no secundário (T9x)', async () => {
  const m = mundo();
  const b = secundario(m);
  const c = secundario(m, OUTRA, 'c');
  plano(b, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
  plano(c, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }]);
  mkdirSync(join(dirDe(m.raiz, OUTRA), 'plano.json'), { recursive: true });
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
  const msg = bloqueou(await emProcesso(b, `${ID} 10`, pr), /pr_sem_a_entrega/);
  assert.match(msg, /ilegível/);
});

/** O prazo que o git travado recebeu do comando: ele morre perto de `ms` (±400 ms, em passos de 0,1 s) e o número de vezes que foi usado é `usos` (0 usos é prova vazia). */
function provaPrazoRecebido(travado, ms, { usos = 1 } = {}) {
  const m = travado.mortes();
  assert.equal(m.length, usos, `o git travado foi usado ${m.length} vez(es), esperado ${usos}`);
  for (const passos of m) assert.ok(passos * 100 >= ms - 400 && passos * 100 <= ms + 400, `o git travado viveu ~${passos / 10} s; o prazo recebido devia ser ~${ms / 1000} s`);
}
/** O relógio de mentira que não anda: a procura recebe exatamente `prazoMs - reserva` (`encerrarEntrega` com `{ agora, prazoMs }`). */
const relogioParado = () => 1_000_000;
const RESTA = (ms) => ({ agora: relogioParado, prazoMs: RESERVA_DA_PROVA_MS + ms });

test('encerrar-orcamento-do-plano: o `HEAD` de um checkout que não diz a branch manda a procura ao git; travado, ele morre no que resta do prazo do comando, 1 vez só (o lote de 20 não o pergunta de novo), e o comando segue como a 2.9.0 com a causa na recusa, sem gravar; o prazo do git volta ao padrão (T9z, T9aa, T9ab, T9bk2, T9cv)', async () => {
  const m = mundo();
  secundario(m); solto(m);
  const ids = Array.from({ length: 20 }, (_, i) => `GM-${30 + i}`);
  const travado = gitTravadoContado(40);
  const antes = todos(m.raiz);
  const pathAntes = process.env.PATH;
  const gh = () => ({ status: 1, stdout: '', stderr: 'gh nao deve ser chamado' });
  let r;
  process.env.PATH = `${travado.dir}:${pathAntes}`;
  try {
    r = await encerrarEntrega(m.raiz, `${ids.join(',')} 10`, 'S-dono', { ...RESTA(600), gh, ghProva: gh });
  } finally { process.env.PATH = pathAntes; }
  assert.equal(r.erro, 'entrega_inexistente', JSON.stringify(r));
  assert.match(r.mensagem, /o git não achou o checkout da entrega/);
  assert.match(r.mensagem, /sigo só com o plano da raiz principal/);
  provaPrazoRecebido(travado, 600); // o git morto na 1ª entrega vale para as outras 19: ninguém o pergunta de novo
  assert.deepEqual(todos(m.raiz), antes, 'nada gravado nem pasta criada');
  // o prazo curto não vaza: um git de 1,2 s depois da recusa ainda lê as worktrees
  const lento = gitFalso({ dorme: [] });
  writeFileSync(join(lento.dir, 'git'), `#!/bin/sh\nfor a in "$@"; do case "$a" in worktree) sleep 1.2;; esac; done\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(lento.dir, 'git'), 0o755);
  process.env.PATH = `${lento.dir}:${pathAntes}`;
  try {
    esquecerWorktrees();
    assert.equal(checkoutParaLer(m.raiz, 'GM-99').motivo, 'nenhum', 'o prazo de depois da recusa é o padrão (5 s), não o que sobrou do prazo do comando');
  } finally { process.env.PATH = pathAntes; definirPrazoGit(); esquecerWorktrees(); }
  // o acerto de 1 entrega também recusa, com a causa, com o git travado
  const m2 = mundo();
  secundario(m2); solto(m2);
  const travado2 = gitTravadoContado(40);
  process.env.PATH = `${travado2.dir}:${pathAntes}`;
  try {
    const r2 = await encerrarEntrega(m2.raiz, `${ID} 10`, 'S-dono', { ...RESTA(600), gh, ghProva: gh });
    assert.equal(r2.erro, 'entrega_inexistente', JSON.stringify(r2));
    assert.match(r2.mensagem, /o git não achou o checkout da entrega/);
  } finally { process.env.PATH = pathAntes; esquecerWorktrees(); definirPrazoGit(); }
  provaPrazoRecebido(travado2, 600);
  // o prazo curto do acerto também não vaza
  const lento2 = gitFalso();
  writeFileSync(join(lento2.dir, 'git'), `#!/bin/sh\nfor a in "$@"; do case "$a" in worktree) sleep 1.2;; esac; done\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(lento2.dir, 'git'), 0o755);
  process.env.PATH = `${lento2.dir}:${pathAntes}`;
  try {
    esquecerWorktrees();
    assert.equal(checkoutParaLer(m2.raiz, 'GM-99').motivo, 'nenhum', 'depois do acerto o prazo do git é o padrão');
  } finally { process.env.PATH = pathAntes; definirPrazoGit(); esquecerWorktrees(); }
  // pastas vazias na raiz (nenhuma recusa antes do git): a procura do plano de cada uma não repete o git morto, e a recusa é a de hoje (pasta sem diário e sem plano) com a causa
  const m3 = mundo();
  secundario(m3); solto(m3);
  for (const id of ids) mkdirSync(dirDe(m3.raiz, id), { recursive: true });
  const travado3 = gitTravadoContado(40);
  process.env.PATH = `${travado3.dir}:${pathAntes}`;
  try {
    const r3 = await encerrarEntrega(m3.raiz, `${ids.join(',')} 10`, 'S-dono', { ...RESTA(600), gh, ghProva: gh });
    assert.equal(r3.erro, 'diario_invalido', JSON.stringify(r3));
    assert.match(r3.mensagem, /pasta sem diário na entrega GM-30/);
    assert.match(r3.mensagem, /aviso do plano: .*o git não achou o checkout da entrega/);
  } finally { process.env.PATH = pathAntes; esquecerWorktrees(); definirPrazoGit(); }
  provaPrazoRecebido(travado3, 600);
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

test('painel-medir-le-o-plano-do-checkout: o plano só no secundário ⇒ o fato `plano` sai com as tasks dele e o PR mergeado NÃO encerra a entrega de plano aberto (regra de hoje de podeEncerrar) (T9i, T9ao)', () => {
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

test('painel-medir-aviso-do-checkout-nao-e-falha: 2 secundários da entrega ⇒ o plano da raiz, e o aviso entra em `avisos`, nunca em `falhas` (T9ap, T9aq)', () => {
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

test('loop-vaga-diario-e-da-raiz-principal: reg.raiz num secundário com diário vazio lá e task em voo na principal ⇒ task_em_voo (o diário lido é o da principal) (T9ak)', async () => {
  const m = mundo();
  const b = secundario(m);
  plano(m.raiz, ID, TASKS('T1'));
  ev(m.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  mkdirSync(dirDe(b, ID), { recursive: true });
  await rejeitaCom(fechar(vagaEmProcesso(m, b)), 'task_em_voo');
});

test('loop-vaga-sem-plano-e-diario-vazio-segue-lista-vazia: diário da principal sem eventos e sem plano ⇒ nada em voo (o fechar passa da leitura e só para na morte da sessão); plano ou diário que não se lê recusa diario_ilegivel (T9al, T9am, T9an)', async () => {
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

test('aviso-do-checkout-nunca-se-perde: a recusa de DEPOIS do plano (decidir, sombra, encerrar, vaga) leva o aviso do checkout, como o sucesso (T9ax, T9az, T9ba, T9bg)', async () => {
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
  plano(c1, ID, TASKS('T1'));
  mkdirSync(dirDe(m2.raiz, ID), { recursive: true });
  const pr = squash(m2.raiz, ['src/outro.ts']);
  bloqueou(hook(c1, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }), /diario_invalido.*aviso do plano: .*2 checkouts/);
  const m3 = mundo();
  secundario(m3, ID, 'a'); secundario(m3, ID, 'c');
  plano(m3.raiz, ID, TASKS('T1'));
  ev(m3.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  await assert.rejects(fechar(vagaEmProcesso(m3, m3.raiz)), (e) => e instanceof Falha && e.erro === 'task_em_voo' && /2 checkouts/.test(e.message));
});

test('git-travado-cabe-no-prazo: o git que não responde no `worktree` recebe o prazo de 1 s por chamada, não os 5 s do padrão: decidir, sombra, medir e a vaga leem a raiz com o motivo no aviso (T9bb a T9be) (T9bb, T9bc, T9bd, T9be, T9bf)', async () => {
  const m = mundo();
  secundario(m);
  plano(m.raiz, ID, TASKS('T1')); registro(m.raiz, ID);
  diarioPronto(m.raiz, ID, ['T1']);
  const tDecidir = gitTravadoContado();
  const r = entregaCli('decidir', m.raiz, comPath(tDecidir.dir));
  assert.equal(r.j.ok, true, JSON.stringify(r.j));
  assert.match(String(r.j.aviso_plano), /worktree list falhou/);
  provaPrazoCurto(tDecidir);
  const tSombra = gitTravadoContado();
  const rs = cli(SCRIPT_SOMBRA, ['perguntar', '--task', 'T1', '--pergunta', 'travado?', '--entrega', ID], m.raiz, comPath(tSombra.dir));
  assert.equal(rs.rc, 0, JSON.stringify(rs.j));
  assert.match(String(rs.j.aviso_plano), /worktree list falhou/);
  provaPrazoCurto(tSombra);
  const pathAntes = process.env.PATH;
  const tMedir = gitTravadoContado();
  process.env.PATH = `${tMedir.dir}:${pathAntes}`;
  try {
    const md = medir(m.raiz, { rodar: rodarMedir(m.raiz), agentes: { session_id: 'S1', agentes: [] }, timeoutMs: 5000, agora: () => Date.now() });
    assert.equal(md.ok, true, JSON.stringify(md));
    assert.ok((md.avisos ?? []).some((a) => /worktree list falhou/.test(a)), `o aviso do git travado entra em avisos: ${JSON.stringify(md.avisos)}`);
    assert.deepEqual(md.falhas, [], 'o git travado é aviso, nunca falha');
  } finally { process.env.PATH = pathAntes; }
  provaPrazoCurto(tMedir);
  const e = vagaEmProcesso(m, m.raiz);
  const tVaga = gitTravadoContado();
  process.env.PATH = `${tVaga.dir}:${pathAntes}`;
  try {
    await rejeitaCom(fechar(e), 'diario_ilegivel');
  } finally { process.env.PATH = pathAntes; }
  provaPrazoCurto(tVaga);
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

test('encerrar-conteudo-so-quem-nao-tem-plano-na-raiz-e-procurado: na prova pelo conteúdo as outras entregas com plano na raiz (GM-21, em 2 checkouts) não são procuradas nem dão aviso; a que tem pasta sem plano (GM-22) é procurada por arquivo, com 1 leitura do config (T9cm)', async () => {
  const m = mundo();
  plano(m.raiz, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  plano(m.raiz, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }]);
  secundario(m, OUTRA, 'a'); secundario(m, OUTRA, 'c');
  mkdirSync(dirDe(m.raiz, 'GM-22'), { recursive: true });
  secundario(m, 'GM-22', 'a'); secundario(m, 'GM-22', 'c');
  const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
  const git = gitComAtraso(0);
  const msg = passou(await emProcesso(m.raiz, `${ID} 10`, pr, { gitDir: git.dir }));
  assert.doesNotMatch(msg, /GM-21 está em|GM-22 está em/, 'o aviso da procura de quem não tem plano em lugar nenhum não sai');
  assert.deepEqual(git.chamadas().filter((c) => /^worktree|^log -1 --format=%ct|^status --porcelain/.test(c)), [], 'a procura é por arquivo: nenhum `worktree list`, `log` nem `status`');
  assert.equal(git.chamadas().filter((c) => /for-each-ref/.test(c)).length, 2, 'o config de origin/HEAD: a leitura da 2.9.0 e 1 da procura, só do GM-22 (pasta sem plano), não a cada outra entrega');
});

test('encerrar-aviso-em-processo: o sucesso com plano na raiz não leva `aviso_plano` nem `mensagem`; a recusa sem aviso não ganha o texto do aviso; o prazo sem folga para a procura (git, com HEAD solto) recusa com a causa no acerto, sem gravar (T9bj, T9bk, T9cd, T9cq)', async () => {
  const m = mundo();
  const b1 = secundario(m, ID, 'a'); secundario(m, ID, 'c');
  plano(m.raiz, ID, TASKS('T1'));
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  const ghProva = () => ({ status: 0, stdout: JSON.stringify(prJson(10, pr)), stderr: '' });
  const r = await encerrarEntrega(b1, `${ID} 10`, 'S-dono', { ghProva });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.aviso_plano, undefined, 'plano na raiz: a procura não roda e não há aviso');
  assert.equal(r.mensagem, undefined, 'sucesso não ganha mensagem');
  const m2 = mundo();
  const c1 = secundario(m2, ID, 'a');
  plano(c1, ID, TASKS('T1'));
  const pr2 = squash(m2.raiz, ['src/x.ts']);
  const r2 = await encerrarEntrega(c1, `${ID} 10`, 'S-dono', { ghProva: () => ({ status: 0, stdout: JSON.stringify(prJson(10, pr2)), stderr: '' }) });
  assert.equal(r2.erro, 'pr_sem_a_entrega', JSON.stringify(r2));
  assert.doesNotMatch(r2.mensagem, /aviso do plano/);
  // sem folga para a procura (git, com o `HEAD` solto de outro checkout): a recusa é a de hoje, com a causa no aviso, e nada se grava
  const m3 = mundo();
  const c3 = secundario(m3, ID, 'a'); solto(m3);
  plano(c3, ID, TASKS('T1'));
  const r3 = await encerrarEntrega(c3, `${ID} 10`, 'S-dono', { ...RESTA(0), ghProva });
  assert.equal(r3.erro, 'entrega_inexistente', JSON.stringify(r3));
  assert.match(r3.mensagem, /prazo do comando/);
  const m4 = mundo();
  const d1 = secundario(m4, ID, 'a'); solto(m4);
  mkdirSync(dirDe(m4.raiz, ID), { recursive: true });
  const r4 = await encerrarEntrega(d1, `${ID} 10`, 'S-dono', { ...RESTA(0), ghProva });
  assert.equal(r4.erro, 'diario_invalido', 'pasta vazia na raiz: a procura do plano também respeita o prazo do comando');
  assert.match(r4.mensagem, /aviso do plano: .*prazo do comando/);
  assert.equal(encerradas(m4.raiz, ID).length, 0);
});

test('encerrar-lote-pulada-leva-o-aviso: entrega já encerrada pelo mesmo PR (pulada), sem plano na raiz e com o checkout em 2 lugares, tem o aviso na resposta (T9bl)', async () => {
  const m = mundo();
  secundario(m, ID, 'a'); secundario(m, ID, 'c');
  plano(m.raiz, OUTRA, TASKS('T1'), { commitar: false });
  ev(m.raiz, ID, 'entrega.encerrada', { entrega: ID, pr: 10, via: 'dono', mergeado_em: MERGED_AT });
  const pr = squash(m.raiz, [`src/${OUTRA}-T1.ts`]);
  const msg = passou(hook(m.raiz, `${ID},${OUTRA} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }));
  assert.match(msg, /puladas \(já encerradas por este PR\): GM-20/);
  assert.match(msg, /Aviso do plano: .*GM-20 está em 2 checkouts/);  // o mesmo lote em processo: o sucesso leva o aviso em `aviso_plano` e nunca ganha `mensagem`
  const m2 = mundo();
  secundario(m2, ID, 'a'); secundario(m2, ID, 'c');
  plano(m2.raiz, OUTRA, TASKS('T1'), { commitar: false });
  ev(m2.raiz, ID, 'entrega.encerrada', { entrega: ID, pr: 10, via: 'dono', mergeado_em: MERGED_AT });
  const pr2 = squash(m2.raiz, [`src/${OUTRA}-T1.ts`]);
  const r2 = await encerrarEntrega(m2.raiz, `${ID},${OUTRA} 10`, 'S-dono', { ghProva: () => ({ status: 0, stdout: JSON.stringify(prJson(10, pr2)), stderr: '' }) });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.match(String(r2.aviso_plano), /2 checkouts/);
  assert.equal(r2.mensagem, undefined, 'sucesso não ganha mensagem');
});

test('sem-aviso-nada-aparece: a recusa e o sucesso sem aviso não trazem `aviso_plano`, "null" nem "undefined" (decidir, sombra, medir, vaga) (T9bn, T9bo, T9bp)', async () => {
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

// ───────────── GM-37 T9 r2 ─────────────

const SEM_PERMISSAO = process.getuid?.() === 0 ? 'o root lê tudo: a cena de permissão não vale' : false;
/** O código da recusa do hook (ou `encerrou` quando passou). */
const codigoDoHook = (r) => /gravacao_parcial|gravacao_recusada|plano_invalido|diario_invalido|entrega_inexistente|pr_sem_a_entrega|pr_nao_conferido|entrega_ja_encerrada/.exec(String(r.j?.reason ?? ''))?.[0] ?? (r.j?.decision === 'block' ? `block:${String(r.j.reason).slice(0, 80)}` : 'encerrou');
const MODOS = [0o000, 0o600, 0o644, 0o400];

test('propria-entrega-sem-permissao-igual-a-2.9.0: a pasta da própria entrega na raiz sem permissão (000, 600, 644, 400), com e sem secundário: a recusa é a de antes da T9 (plano ilegível, nunca gravação recusada nem parcial) e nada é gravado (T9bq)', { skip: SEM_PERMISSAO }, () => {
  const esperado = { 0: 'diario_invalido', 0o600: 'plano_invalido', 0o644: 'plano_invalido', 0o400: 'plano_invalido' };
  // o plano na raiz (sem e com secundário) e só no secundário (2a: a pasta da raiz existe, sem permissão, e o checkout da entrega tem o plano)
  for (const [comSec, planoNo] of [[false, 'raiz'], [true, 'raiz'], [true, 'secundario']]) for (const modo of MODOS) {
    const m = mundo();
    const b = comSec ? secundario(m) : null;
    if (planoNo === 'raiz') plano(m.raiz, ID, TASKS('T1')); else { plano(b, ID, TASKS('T1')); mkdirSync(dirDe(m.raiz, ID), { recursive: true }); }
    const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
    const rotulo = `${comSec ? 'com' : 'sem'} secundário, plano ${planoNo === 'raiz' ? 'na raiz' : 'só no secundário'}, modo ${modo.toString(8)}`;
    chmodSync(dirDe(m.raiz, ID), modo);
    try {
      assert.equal(codigoDoHook(hook(m.raiz, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) })), esperado[modo], rotulo);
    } finally { chmodSync(dirDe(m.raiz, ID), 0o755); }
    assert.equal(encerradas(m.raiz, ID).length, 0, `${rotulo}: nada gravado`);
    assert.deepEqual(readdirSync(dirDe(m.raiz, ID)), planoNo === 'raiz' ? ['plano.json'] : [], `${rotulo}: nenhum arquivo novo na pasta`);
  }
});

test('outra-entrega-sem-permissao-nao-cede: a pasta de OUTRA entrega na raiz sem permissão (000, 600, 644, 400), com o plano da raiz citando o arquivo e o do secundário não ⇒ o conteúdo não prova (pr_sem_a_entrega, plano ilegível), como na 2.9.0 (T9br)', { skip: SEM_PERMISSAO }, () => {
  for (const modo of MODOS) {
    const m = mundo();
    const c = secundario(m, OUTRA, 'c');
    plano(m.raiz, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
    plano(m.raiz, OUTRA, [{ id: 'T1', arquivos: ['src/comum.ts'] }], { em: IDADE(9) });
    plano(c, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }], { em: IDADE(1) });
    const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
    chmodSync(dirDe(m.raiz, OUTRA), modo);
    let msg;
    try { msg = bloqueou(hook(m.raiz, `${ID} 10`, { gh: ghDaPr(10, pr) }), /pr_sem_a_entrega/); } finally { chmodSync(dirDe(m.raiz, OUTRA), 0o755); }
    assert.match(msg, /GM-21.*ilegível/, `modo ${modo.toString(8)}: ${msg}`);
    assert.equal(encerradas(m.raiz, ID).length, 0, `modo ${modo.toString(8)}`);
  }
});

test('checkout-com-entregas-sem-permissao-nao-cede: a pasta `.harness/entregas` de um secundário que não se lista ⇒ não sei se há entrega lá, e na dúvida só o plano.json prova (T9bs)', { skip: SEM_PERMISSAO }, async () => {
  const m = mundo();
  const b = secundario(m);
  const d = secundario(m, 'GM-22', 'd');
  plano(b, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
  mkdirSync(join(d, '.harness', 'entregas'), { recursive: true });
  chmodSync(join(d, '.harness', 'entregas'), 0o000);
  let msg;
  try { msg = bloqueou(await emProcesso(b, `${ID} 10`, pr), /pr_sem_a_entrega/); } finally { chmodSync(join(d, '.harness', 'entregas'), 0o755); }
  assert.match(msg, /plano de [^ ]*sec-GM-22-d\/\.harness\/entregas ilegível: só o plano\.json prova/, 'a mensagem diz qual pasta não se lista');
  assert.equal(encerradas(m.raiz, ID).length, 0);
});

test('caminho-que-nao-e-pasta-e-ausente-so-com-enotdir: `.harness` da raiz é um arquivo (ENOTDIR) e o checkout da entrega tem a pasta ⇒ a pasta da raiz é ausente e vale a do checkout: a recusa NÃO é entrega_inexistente (T9bt)', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  writeFileSync(join(m.raiz, '.harness'), 'arquivo no lugar da pasta\n');
  const r = hook(b, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) });
  assert.notEqual(codigoDoHook(r), 'entrega_inexistente', String(r.j?.reason));
  assert.equal(codigoDoHook(r), 'gravacao_parcial', String(r.j?.reason)); // acha o plano em B, prova a PR e só falha ao gravar onde não há pasta (ENOTDIR no mkdir)
});

// ───────────── o encerrar sem secundário não pergunta nada a mais ao git ─────────────

/** As chamadas da procura do checkout: `worktree list` e a leitura do config de origin/HEAD (`for-each-ref`); o `contexto` do hook faz 1 leitura do config por conta própria, e essa não é da procura. */
/** As chamadas de git que SÓ a procura do checkout faz: `worktree`, a 2ª leitura do config (a 1ª é da prova), o `log -1 --format=%ct` e o `status --porcelain` do plano. */
const chamadasDaProcura = (g) => [...dosCheckouts(g), ...g.chamadas().filter((x) => /^log -1 --format=%ct|^status --porcelain/.test(x))];
const dosCheckouts = (g) => {
  const c = g.chamadas();
  return [...c.filter((x) => /^worktree/.test(x)), ...c.filter((x) => /for-each-ref/.test(x)).slice(1)];
};

test('encerrar-sem-secundario-nao-pergunta-ao-git-dos-checkouts: raiz com 1 só worktree ⇒ nenhuma chamada de `worktree` nem leitura do config de origin/HEAD, no acerto, na pasta ausente e na prova pelo conteúdo; o resultado é o de antes da T9 (T9bu, T9bv, T9bx)', () => {
  { // acerto
    const m = mundo();
    plano(m.raiz, ID, TASKS('T1'));
    const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
    const git = gitComAtraso(0);
    passou(hook(m.raiz, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }), pathExtra: [git.dir] }));
    assert.equal(encerradas(m.raiz, ID).length, 1);
    assert.ok(git.chamadas().length > 0, 'o git falso foi usado (a prova mesma chama o git)');
    assert.deepEqual(dosCheckouts(git), [], 'acerto sem secundário');
  }
  { // pasta ausente na raiz, sem checkout nenhum
    const m = mundo();
    const git = gitComAtraso(0);
    const pr = squash(m.raiz, ['src/x.ts']);
    bloqueou(hook(m.raiz, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }), pathExtra: [git.dir] }), /entrega_inexistente/);
    assert.deepEqual(dosCheckouts(git), [], 'pasta ausente sem secundário');
  }
  { // prova pelo conteúdo: os planos das outras entregas
    const m = mundo();
    plano(m.raiz, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
    plano(m.raiz, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }]);
    mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
    const git = gitComAtraso(0);
    passou(hook(m.raiz, `${ID} 10`, { gh: ghDaPr(10, pr), pathExtra: [git.dir] }));
    assert.equal(encerradas(m.raiz, ID).length, 1);
    assert.ok(git.chamadas().length > 0);
    assert.deepEqual(dosCheckouts(git), [], 'prova pelo conteúdo sem secundário');
  }
  { // pasta vazia na raiz (sem plano.json) e nenhum secundário: o acerto recusa sem perguntar ao git dos checkouts
    const m = mundo();
    mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    const pr = squash(m.raiz, ['src/x.ts']);
    const git = gitComAtraso(0);
    bloqueou(hook(m.raiz, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }), pathExtra: [git.dir] }), /diario_invalido/);
    assert.deepEqual(dosCheckouts(git), [], 'plano ausente sem secundário');
  }
});

test('encerrar-com-secundario-procura-por-arquivo: lote de 3 sem plano na raiz, cada um com o plano no secundário dele ⇒ nenhum `git worktree list`, 1 só leitura do config de origin/HEAD (a leitura boa fica guardada) e as 3 encerram (T9by)', () => {
  const m = mundo();
  const ids = ['GM-30', 'GM-31', 'GM-32'];
  for (const id of ids) { const b = secundario(m, id, 'z'); plano(b, id, TASKS('T1')); }
  const pr = squash(m.raiz, ids.map((id) => `src/${id}-T1.ts`));
  const git = gitComAtraso(0);
  passou(hook(m.raiz, `${ids.join(',')} 10`, { gh: ghFalso({ 10: prJson(10, pr) }), pathExtra: [git.dir] }));
  for (const id of ids) assert.equal(encerradas(m.raiz, id).length, 1, id);
  assert.equal(git.chamadas().filter((c) => /^worktree/.test(c)).length, 0, git.chamadas().join(' | '));
  assert.equal(git.chamadas().filter((c) => /for-each-ref/.test(c)).length, 2, `a leitura da 2.9.0 e 1 da procura, não 1 por entrega: ${git.chamadas().join(' | ')}`);
});

test('conta-do-hook: o prazo absoluto do comando (8,5 s) + 1,5 s de folga (node, gravação) cabem no timeout do hook do encerrar; a procura deixa a prova e a gravação (RV6) (T9cb, T9cy, T9cz)', () => {
  const hooks = JSON.parse(readFileSync(join(GATES, '..', 'hooks', 'hooks.json'), 'utf8'));
  const entradas = Object.values(hooks.hooks).flat().filter((e) => new RegExp(e.matcher ?? '$^').test(`${PREFIXO}encerrar`));
  const timeouts = entradas.flatMap((e) => e.hooks.filter((h) => /comando-dono/.test(h.command)).map((h) => h.timeout));
  assert.equal(timeouts.length, 1, JSON.stringify(entradas));
  assert.equal(LIMITES_DA_PROVA.total_ms, 6000);
  assert.equal(PRAZO_COMANDO_MS, 8500);
  assert.equal(RESERVA_DA_PROVA_MS, 3500);
  assert.equal(RESERVA_DE_GRAVAR_MS, 1500);
  assert.ok(PRAZO_COMANDO_MS + 1500 <= timeouts[0] * 1000, `${PRAZO_COMANDO_MS} + 1500 > ${timeouts[0] * 1000}`);
  assert.ok(RESERVA_DE_GRAVAR_MS >= 1000 + 500, 'a reserva da gravação cobre o git config (1 s) e a gravação');
  assert.ok(RESERVA_DA_PROVA_MS >= RESERVA_DE_GRAVAR_MS + 2000, 'a reserva da prova deixa ao menos 2 s à prova (gh e git)');
});

test('encerrar-conteudo-git-travado-na-procura-das-outras: o plano de outra entrega que só existe no secundário (sem plano na raiz), com um `HEAD` solto que manda a procura ao git travado: o git morre no que resta do prazo, 1 vez só, o plano dela não é visto e a prova pelo conteúdo ENCERRA como a 2.9.0, com a causa em `aviso_plano`', async () => {
  const m = mundo();
  const c = secundario(m, OUTRA, 'c'); solto(m);
  plano(m.raiz, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
  plano(c, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }]);
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
  const travado = gitTravadoContado(40);
  const pathAntes = process.env.PATH;
  esquecerWorktrees();
  process.env.PATH = `${travado.dir}:${pathAntes}`;
  let r;
  try {
    r = await encerrarEntrega(m.raiz, `${ID} 10`, 'S-dono', {
      // depois da prova só a folga da gravação fica de fora: o git da procura recebe o que resta (1,5 s em 3 s de prazo para a prova e a procura)
      agora: relogioParado, prazoMs: RESERVA_DE_GRAVAR_MS + 1500, reservaProvaMs: RESERVA_DE_GRAVAR_MS,
      ghProva: () => ({ status: 0, stdout: JSON.stringify(prJson(10, pr, { mergedAt: pr.mergedAt })), stderr: '' }),
      git: (args, cwd, t) => spawnSync(GIT_REAL, args, { cwd, encoding: 'utf8', timeout: t }),
    });
  } finally { process.env.PATH = pathAntes; esquecerWorktrees(); definirPrazoGit(); }
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.modo, 'conteudo');
  assert.match(r.aviso_plano, /o git não achou o checkout da entrega/);
  assert.match(r.aviso_plano, /sigo só com o plano da raiz principal/);
  assert.equal(encerradas(m.raiz, ID).length, 1);
  provaPrazoRecebido(travado, 1500);
});

// ───────────── git lento e são: o que a 2.9.0 encerra a T9 encerra (relógio e git injetados; contagem de chamadas e prazo recebido, nenhum teste dorme perto do prazo) ─────────────

/** Relógio de mentira: `agora()` em ms; `avanca(s)` soma `s` segundos sem dormir. */
function relogio() { let t = 1_000_000; return { agora: () => t, avanca: (s) => { t += Math.round(s * 1000); } }; }
/** O subcomando de uma linha do log do git falso: pula `-C <dir>`, `-c <k=v>` e opções soltas (`--no-replace-objects`). */
const verboDe = (linha) => {
  const t = String(linha).split(' ');
  for (let i = 0; i < t.length; i++) { if (t[i] === '-C' || t[i] === '-c') { i++; continue; } if (!t[i].startsWith('-')) return t[i]; }
  return '';
};
const NUMERO_DE = { acerto: 1, lote2: 2, lote5: 5, lote20: 20, conteudo: 1 };
/**
 * As chamadas de git (e de gh) do `encerrar` na 2.9.0, por comando, em ordem: `path` = o git do PATH (o contexto, a base da entrega, o autor), `prova` = o que a prova chama (gh e git injetados).
 * Gravadas rodando esta mesma tabela contra os scripts da 2.9.0 (base fe0ce4a8); nos 4 estados com plano na raiz (só raiz, 2b, 2c, empate) a lista é a mesma, porque a 2.9.0 nunca olha o secundário.
 */
const COM_PROVA_CURTA = ['gh', 'cat-file', 'merge-base'];
const LISTA_2_9_0 = {
  acerto: { path: ['rev-parse', 'rev-parse', 'for-each-ref', 'show', 'show', 'config'], prova: COM_PROVA_CURTA },
  lote2: { path: ['rev-parse', 'for-each-ref', 'show', 'show', 'config'], prova: COM_PROVA_CURTA },
  lote5: { path: ['rev-parse', 'for-each-ref', 'show', 'show', 'config'], prova: COM_PROVA_CURTA },
  lote20: { path: ['rev-parse', 'for-each-ref', 'show', 'show', 'config'], prova: COM_PROVA_CURTA },
  conteudo: { path: ['rev-parse', 'rev-parse', 'for-each-ref', 'show', 'show', 'config'], prova: ['gh', 'cat-file', 'merge-base', 'merge-base', 'rev-parse', 'diff', 'log'] },
};

/** A cena `estado` do plano × `comando`: a PR já mergeada, os planos nos checkouts, 1 secundário na entrega (menos em 'raiz'). Devolve `{ m, ids, pr }`. */
function cenaDaTabela(estado, comando) {
  const m = mundo();
  const n = NUMERO_DE[comando];
  const ids = comando === 'conteudo' ? [ID] : Array.from({ length: n }, (_, i) => (n === 1 ? ID : `GM-${30 + i}`));
  const tasksDe = (id) => (comando === 'conteudo' ? [{ id: 'T1', arquivos: ['src/comum.ts'] }] : TASKS('T1'));
  const b = estado === 'raiz' ? null : secundario(m, ids[0], 'b'); // criado antes do plano: no 2b ele carrega a entrega sem o plano
  if (estado !== '2a') ids.forEach((id, i) => plano(m.raiz, id, tasksDe(id), { commitar: i === 0, em: IDADE(9) }));
  if (estado === '2c') plano(b, ids[0], [{ id: 'T1', arquivos: ['src/so-no-secundario.ts'] }], { em: IDADE(1) });
  if (estado === 'empate') plano(b, ids[0], [{ id: 'T1', arquivos: ['src/so-no-secundario.ts'] }], { em: IDADE(9) });
  if (estado === '2a') { ids.forEach((id, i) => { if (i > 0) plano(m.raiz, id, tasksDe(id), { commitar: false }); }); plano(b, ids[0], tasksDe(ids[0])); }
  if (comando === 'conteudo') {
    plano(m.raiz, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }]);
    mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    return { m, ids, pr: perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } }) };
  }
  return { m, ids, pr: squash(m.raiz, ids.map((id) => `src/${id}-T1.ts`)) };
}

/**
 * As cenas em que a procura do plano roda: `outra` (prova pelo conteúdo; a OUTRA entrega só existe no secundário, sem plano na raiz) e `diario` (lote de 2; a primeira tem diário na raiz e plano só no secundário,
 * e o plano.json dela vem na PR). Devolve `{ m, ids, pr }`.
 */
function cenaDaProcura(estado) {
  const m = mundo();
  if (estado === 'outra') {
    const c = secundario(m, OUTRA, 'c');
    plano(m.raiz, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
    plano(c, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }]);
    mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    return { m, ids: [ID], pr: perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } }) };
  }
  const ids = ['GM-30', 'GM-31'];
  const b = secundario(m, ids[0], 'z');
  plano(b, ids[0], TASKS('T1'));
  plano(m.raiz, ids[1], TASKS('T1'));
  ev(m.raiz, ids[0], 'task.iniciada', { task: 'T1', papel: 'implementador' });
  const pr = squash(m.raiz, [`.harness/entregas/${ids[0]}/plano.json`, `src/${ids[1]}-T1.ts`]);
  rmSync(join(dirDe(m.raiz, ids[0]), 'plano.json'), { force: true });
  return { m, ids, pr };
}

/** Roda o `encerrar` em processo: relógio e git da prova injetados (cada chamada "gasta" `atraso` s do relógio de mentira), o git do PATH só registra. `prova[i]` = `{ verbo, prazo }` recebido. */
async function encerrarContado(estado, comando, atraso) {
  const { m, ids, pr } = estado === 'outra' || estado === 'diario' ? cenaDaProcura(estado) : cenaDaTabela(estado, comando);
  const rel = relogio();
  const log = gitComAtraso(0);
  const prova = [];
  const pathAntes = process.env.PATH;
  esquecerWorktrees();
  process.env.PATH = `${log.dir}:${pathAntes}`;
  let r;
  try {
    r = await encerrarEntrega(m.raiz, `${ids.join(',')} 10`, 'S-dono', {
      agora: rel.agora,
      ghProva: (_n, _cwd, t) => { prova.push({ verbo: 'gh', prazo: t }); rel.avanca(atraso); return { status: 0, stdout: JSON.stringify(prJson(10, pr, { mergedAt: pr.mergedAt })), stderr: '' }; },
      git: (args, cwd, t) => { prova.push({ verbo: args[0], prazo: t }); rel.avanca(atraso); return spawnSync(GIT_REAL, args, { cwd, encoding: 'utf8', timeout: 20_000, maxBuffer: 8 * 1024 * 1024 }); },
    });
  } finally { process.env.PATH = pathAntes; esquecerWorktrees(); definirPrazoGit(); }
  return { r, m, ids, path: log.chamadas().map(verboDe), prova };
}

const ATRASOS = { acerto: [0.3, 0.6, 0.8], lote2: [0.6], lote5: [0.6], lote20: [0.6], conteudo: [0.3, 0.6] };
for (const comando of Object.keys(NUMERO_DE)) {
  test(`git-lento-${comando}: o ${comando} com plano na raiz (só raiz, 2b, 2c, empate) e o git de 0,3 a 0,8 s por chamada encerra, com as MESMAS chamadas de git da 2.9.0 na mesma ordem, e cada chamada da prova recebe o prazo inteiro dela${{ acerto: ' (T9de)', lote20: ' (T9df)', conteudo: ' (T9dg)' }[comando] ?? ''}`, async () => {
    for (const estado of ['raiz', '2b', '2c', 'empate']) {
      for (const atraso of ATRASOS[comando]) {
        const { r, m, ids, path, prova } = await encerrarContado(estado, comando, atraso);
        const onde = `${estado}, atraso ${atraso}`;
        assert.equal(r.ok, true, `${onde}: ${JSON.stringify(r)}`);
        for (const id of ids) assert.equal(encerradas(m.raiz, id).length, 1, `${onde}: ${id}`);
        assert.ok(prova.length >= 3, `${onde}: a prova usou o gh e o git injetados`);
        for (const c of prova) assert.ok(c.prazo >= (c.verbo === 'gh' ? LIMITES_DA_PROVA.gh_ms : LIMITES_DA_PROVA.git_ms), `${onde}: ${c.verbo} recebeu ${c.prazo} ms`);
        assert.deepEqual(path, LISTA_2_9_0[comando].path, `${onde}: git do PATH diferente do da 2.9.0`);
        assert.deepEqual(prova.map((c) => c.verbo), LISTA_2_9_0[comando].prova, `${onde}: chamadas da prova diferentes das da 2.9.0`);
      }
    }
  });
}

test('git-lento-so-secundario: o plano só no secundário (2a) é achado por arquivo, sem `worktree list`, com o git de 0,6 s por chamada na prova, no acerto e no lote de 2; a única chamada a mais que a da 2.9.0 é a leitura do config de origin/HEAD (for-each-ref e show)', async () => {
  for (const comando of ['acerto', 'lote2']) {
    const { r, m, ids, path, prova } = await encerrarContado('2a', comando, 0.6);
    assert.equal(r.ok, true, `${comando}: ${JSON.stringify(r)}`);
    for (const id of ids) assert.equal(encerradas(m.raiz, id).length, 1, `${comando}: ${id}`);
    assert.equal(path.filter((v) => v === 'worktree').length, 0, `${comando}: ${path.join(' ')}`);
    const contar = (lista, v) => lista.filter((x) => x === v).length;
    const da290 = LISTA_2_9_0[comando].path;
    assert.equal(contar(path, 'for-each-ref'), contar(da290, 'for-each-ref') + 1, `${comando}: ${path.join(' ')}`);
    assert.equal(contar(path, 'show'), contar(da290, 'show') + 1, `${comando}: ${path.join(' ')}`);
    assert.deepEqual(path.filter((v) => v !== 'for-each-ref' && v !== 'show'), da290.filter((v) => v !== 'for-each-ref' && v !== 'show'), `${comando}: o resto é a lista da 2.9.0`);
    assert.deepEqual(prova.map((c) => c.verbo), LISTA_2_9_0[comando].prova, `${comando}: a prova chama o que a 2.9.0 chama`);
  }
});

test('git-lento-da-procura: a prova pelo conteúdo com OUTRA entrega só no secundário (sem plano na raiz) e o lote de 2 com diário na raiz e o plano só no secundário, com o git de 0,3 a 0,8 s por chamada, encerram como a 2.9.0 encerra: o conteúdo faz só a leitura do config a mais, o lote com o plano.json na PR nenhuma chamada a mais, e a prova chama o que a 2.9.0 chama (T9dt, T9du)', async () => {
  const sem = (lista) => lista.filter((v) => v !== 'for-each-ref' && v !== 'show');
  for (const atraso of [0.3, 0.5, 0.8]) {
    const o = await encerrarContado('outra', 'conteudo', atraso);
    assert.equal(o.r.ok, true, `outra, atraso ${atraso}: ${JSON.stringify(o.r)}`);
    assert.equal(encerradas(o.m.raiz, ID).length, 1);
    assert.deepEqual(sem(o.path), sem(LISTA_2_9_0.conteudo.path), `outra, atraso ${atraso}: ${o.path.join(' ')}`);
    assert.equal(o.path.filter((v) => v === 'for-each-ref').length, 2, `outra: a 2.9.0 e a procura: ${o.path.join(' ')}`);
    assert.deepEqual(o.prova.map((c) => c.verbo), LISTA_2_9_0.conteudo.prova);
    for (const c of o.prova) assert.ok(c.prazo >= (c.verbo === 'gh' ? LIMITES_DA_PROVA.gh_ms : LIMITES_DA_PROVA.git_ms), `outra, atraso ${atraso}: ${c.verbo} recebeu ${c.prazo} ms`);
    const d = await encerrarContado('diario', 'lote2', atraso);
    assert.equal(d.r.ok, true, `diario, atraso ${atraso}: ${JSON.stringify(d.r)}`);
    for (const id of d.ids) assert.equal(encerradas(d.m.raiz, id).length, 1, id);
    assert.deepEqual(d.path, LISTA_2_9_0.lote2.path, `diario, atraso ${atraso}: nenhuma chamada de git a mais que a 2.9.0`);
    assert.deepEqual(d.prova.map((c) => c.verbo), LISTA_2_9_0.lote2.prova);
    for (const c of d.prova) assert.ok(c.prazo >= (c.verbo === 'gh' ? LIMITES_DA_PROVA.gh_ms : LIMITES_DA_PROVA.git_ms), `diario, atraso ${atraso}: ${c.verbo} recebeu ${c.prazo} ms`);
  }
});

// ───────────── o aviso do checkout em TODA recusa de carregarPlano e de tasksDaVaga ─────────────

test('decidir-toda-recusa-do-plano-leva-o-aviso: 2 checkouts e o plano da raiz fora de JSON, fora da forma ou de outra entrega ⇒ plano_invalido com o aviso na mensagem (1 cena por saída) (T9cg, T9ch, T9ci)', () => {
  const planos = {
    'fora de JSON': '{ torto',
    'fora da forma': JSON.stringify({ entrega: ID, spec: 'docs/spec.md', tasks: 'nao-e-lista' }),
    'de outra entrega': planoTxt(OUTRA, TASKS('T1')),
  };
  for (const [rotulo, texto] of Object.entries(planos)) {
    const m = mundo();
    const b1 = secundario(m, ID, 'a'); secundario(m, ID, 'c');
    escrever(m.raiz, join('.harness', 'entregas', ID, 'plano.json'), texto);
    const r = entregaCli('decidir', b1);
    assert.equal(r.j.erro, 'plano_invalido', `${rotulo}: ${JSON.stringify(r.j)}`);
    assert.match(r.j.mensagem, /2 checkouts/, `${rotulo}: a recusa leva o aviso do checkout`);
  }
  // sem aviso (1 só checkout) a mensagem não ganha texto nenhum
  const m2 = mundo();
  escrever(m2.raiz, join('.harness', 'entregas', ID, 'plano.json'), '{ torto');
  const r2 = entregaCli('decidir', m2.raiz);
  assert.equal(r2.j.erro, 'plano_invalido');
  assert.doesNotMatch(r2.j.mensagem, /checkouts|null|undefined/);
});

test('vaga-toda-recusa-leva-o-aviso: 2 checkouts e task em voo fora do plano, plano da raiz fora de JSON ou diário corrompido ⇒ diario_ilegivel com o aviso (1 cena por saída) (T9cj, T9ck, T9cl)', async () => {
  const cenas = {
    'task fora do plano': (m) => { plano(m.raiz, ID, TASKS('T1')); ev(m.raiz, ID, 'task.iniciada', { task: 'TX', papel: 'implementador' }); },
    'plano fora de JSON': (m) => { escrever(m.raiz, join('.harness', 'entregas', ID, 'plano.json'), '{ torto'); ev(m.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' }); },
    'diário corrompido': (m) => { plano(m.raiz, ID, TASKS('T1')); escrever(m.raiz, join('.harness', 'entregas', ID, 'events.loop.jsonl'), 'isto nao e json\n'); },
  };
  for (const [rotulo, montar] of Object.entries(cenas)) {
    const m = mundo();
    secundario(m, ID, 'a'); secundario(m, ID, 'c');
    montar(m);
    await assert.rejects(fechar(vagaEmProcesso(m, m.raiz)), (e) => e instanceof Falha && e.erro === 'diario_ilegivel' && /2 checkouts/.test(e.message), rotulo);
  }
  // sem aviso (1 só checkout) a mensagem não ganha texto nenhum
  const m2 = mundo();
  escrever(m2.raiz, join('.harness', 'entregas', ID, 'plano.json'), '{ torto');
  ev(m2.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  await assert.rejects(fechar(vagaEmProcesso(m2, m2.raiz)), (e) => e instanceof Falha && e.erro === 'diario_ilegivel' && !/checkouts|null|undefined/.test(e.message));
});

test('aviso-na-recusa-do-decidir: a recusa de DEPOIS do plano (registro não commitado) com 2 checkouts leva `aviso_plano` (T9ay)', () => {
  const m = mundo();
  const b1 = secundario(m, ID, 'a'); secundario(m, ID, 'c');
  plano(m.raiz, ID, TASKS('T1'));
  diarioPronto(m.raiz, ID, ['T1']);
  const r = entregaCli('decidir', b1);
  assert.equal(r.j.erro, 'registro_nao_commitado', JSON.stringify(r.j));
  assert.match(String(r.j.aviso_plano), /2 checkouts/);
});

test('encerrar-pasta-da-entrega-git-travado-uma-vez: o lote de ids sem pasta na raiz, com secundário de `HEAD` solto e git travado, pergunta ao git 1 vez só, no que resta do prazo do comando, e recusa entrega_inexistente com a causa (T9y)', async () => {
  const m = mundo();
  secundario(m, 'GM-29', 'z'); solto(m);
  const ids = ['GM-30', 'GM-31', 'GM-32', 'GM-33', 'GM-34'];
  const travado = gitTravadoContado(40);
  const pathAntes = process.env.PATH;
  const gh = () => ({ status: 1, stdout: '', stderr: 'gh nao deve ser chamado' });
  esquecerWorktrees();
  process.env.PATH = `${travado.dir}:${pathAntes}`;
  let r;
  try { r = await encerrarEntrega(m.raiz, `${ids.join(',')} 10`, 'S-dono', { ...RESTA(600), gh, ghProva: gh }); } finally { process.env.PATH = pathAntes; esquecerWorktrees(); definirPrazoGit(); }
  assert.equal(r.erro, 'entrega_inexistente', JSON.stringify(r));
  assert.match(r.mensagem, /o git não achou o checkout da entrega/);
  provaPrazoRecebido(travado, 600);
});

test('encerrar-conteudo-outra-ilegivel-na-raiz-nao-procura: o plano.json da outra entrega na raiz não se lê, em 2 checkouts ⇒ só o plano.json prova (pr_sem_a_entrega) e a procura do checkout dela não roda', () => {
  const m = mundo();
  plano(m.raiz, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  escrever(m.raiz, join('.harness', 'entregas', OUTRA, 'plano.json'), '{ torto');
  secundario(m, OUTRA, 'a'); secundario(m, OUTRA, 'c');
  const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
  const git = gitComAtraso(0);
  const msg = bloqueou(hook(m.raiz, `${ID} 10`, { gh: ghDaPr(10, pr), pathExtra: [git.dir] }), /pr_sem_a_entrega/);
  assert.match(msg, /GM-21\) ilegível|ilegível/);
  assert.deepEqual(chamadasDaProcura(git), []);
});

test('encerrar-acerto-um-prazo-so: depois de uma procura a prova recebe só o que o prazo do comando deixa (menos a folga da gravação); sem procura (plano na raiz) recebe o orçamento inteiro dela (T9cu)', async () => {
  const gh = (pr, tempos) => (n, cwd, t) => { tempos.push(t); return { status: 0, stdout: JSON.stringify(prJson(10, pr)), stderr: '' }; };
  { // plano só no secundário: a procura roda, a prova tira do que resta de 4,5 s
    const m = mundo();
    const b = secundario(m);
    plano(b, ID, TASKS('T1'));
    const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
    const tempos = [];
    esquecerWorktrees();
    const r = await encerrarEntrega(m.raiz, `${ID} 10`, 'S-dono', { agora: relogioParado, prazoMs: RESERVA_DA_PROVA_MS + 1000, ghMs: 60_000, ghProva: gh(pr, tempos) });
    esquecerWorktrees(); definirPrazoGit();
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(tempos.length, 1, 'o gh da prova foi usado');
    assert.ok(tempos[0] <= RESERVA_DA_PROVA_MS + 1000 - RESERVA_DE_GRAVAR_MS, `a prova recebeu ${tempos[0]} ms, o prazo do comando só deixava ${RESERVA_DA_PROVA_MS + 1000 - RESERVA_DE_GRAVAR_MS}`);
  }
  { // plano só no secundário, com a procura pelo git (um HEAD solto): a prova também tira do que resta
    const m = mundo();
    const b = secundario(m); solto(m);
    plano(b, ID, TASKS('T1'));
    const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
    const tempos = [];
    esquecerWorktrees();
    const r = await encerrarEntrega(m.raiz, `${ID} 10`, 'S-dono', { agora: relogioParado, prazoMs: RESERVA_DA_PROVA_MS + 1000, ghMs: 60_000, ghProva: gh(pr, tempos) });
    esquecerWorktrees(); definirPrazoGit();
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(tempos[0] <= RESERVA_DA_PROVA_MS + 1000 - RESERVA_DE_GRAVAR_MS, `a prova recebeu ${tempos[0]} ms, o prazo do comando só deixava ${RESERVA_DA_PROVA_MS + 1000 - RESERVA_DE_GRAVAR_MS}`);
  }
  { // plano na raiz: nenhuma procura, a prova tem o orçamento inteiro (6 s), como na 2.9.0
    const m = mundo();
    secundario(m);
    plano(m.raiz, ID, TASKS('T1'));
    const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
    const tempos = [];
    esquecerWorktrees();
    const r = await encerrarEntrega(m.raiz, `${ID} 10`, 'S-dono', { agora: relogioParado, prazoMs: RESERVA_DA_PROVA_MS + 1000, ghMs: 60_000, ghProva: gh(pr, tempos) });
    esquecerWorktrees(); definirPrazoGit();
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(tempos[0] > 5000, `sem procura a prova recebe o orçamento inteiro (${tempos[0]} ms)`);
  }
});

// ───────────── GM-37 T9 c2: o registro do git por arquivo, a procura sob prazo ─────────────

test('encerrar-registro-do-git-sem-permissao-pode-haver-secundario: `.git/worktrees` que não se lê ⇒ pode haver secundário: a procura pergunta ao git (acerto com a pasta ausente) e na prova pelo conteúdo só o plano.json prova, dizendo qual pasta não se lê (RV5, T9cr) (T9bi, T9bw, T9cr)', { skip: SEM_PERMISSAO }, () => {
  { // acerto: a pasta da entrega não está na raiz; sem poder ler o registro o hook pergunta ao git em vez de dar a pasta por ausente
    const m = mundo();
    const b = secundario(m);
    plano(b, ID, TASKS('T1'));
    const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
    const reg = join(m.raiz, '.git', 'worktrees');
    const git = gitComAtraso(0);
    chmodSync(reg, 0o000);
    try { hook(m.raiz, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }), pathExtra: [git.dir] }); } finally { chmodSync(reg, 0o755); }
    assert.ok(git.chamadas().some((c) => /^worktree list/.test(c)), `o git foi perguntado: ${git.chamadas().join(' | ')}`);
  }
  { // conteúdo: os nomes das entregas dos secundários não se leem ⇒ só o plano.json prova
    const m = mundo();
    secundario(m);
    plano(m.raiz, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
    mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
    const reg = join(m.raiz, '.git', 'worktrees');
    chmodSync(reg, 0o000);
    let msg;
    try { msg = bloqueou(hook(m.raiz, `${ID} 10`, { gh: ghDaPr(10, pr) }), /pr_sem_a_entrega/); } finally { chmodSync(reg, 0o755); }
    assert.match(msg, /plano de \.git\/worktrees ilegível: só o plano\.json prova/);
    assert.equal(encerradas(m.raiz, ID).length, 0);
  }
});

test('encerrar-gitdir-relativo-e-ilegivel: o nome da entrega que só existe no secundário sai do `gitdir` do registro (absoluto ou relativo à pasta do registro); o `gitdir` que não se lê ⇒ só o plano.json prova, dizendo qual (T9cs, T9ct)', { skip: SEM_PERMISSAO }, async () => {
  const cena = () => {
    const m = mundo();
    const b = secundario(m);
    const c = secundario(m, OUTRA, 'c');
    plano(b, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
    plano(c, OUTRA, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
    mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    const nome = readdirSync(join(m.raiz, '.git', 'worktrees')).find((n) => /GM-21/.test(n));
    return { m, b, c, nome, pr: perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } }) };
  };
  { // relativo: o mesmo resultado do absoluto (a outra cita o arquivo: o conteúdo não prova)
    const { m, b, c, nome, pr } = cena();
    const arq = join(m.raiz, '.git', 'worktrees', nome, 'gitdir');
    writeFileSync(arq, `${relative(join(m.raiz, '.git', 'worktrees', nome), join(c, '.git'))}\n`);
    const msg = bloqueou(await emProcesso(b, `${ID} 10`, pr), /pr_sem_a_entrega/);
    assert.match(msg, /outro plano|só arquivo comum/, msg);
  }
  { // ilegível: o `gitdir` sem permissão ⇒ só o plano.json prova
    const { m, b, nome, pr } = cena();
    const arq = join(m.raiz, '.git', 'worktrees', nome, 'gitdir');
    chmodSync(arq, 0o000);
    let msg;
    try { msg = bloqueou(await emProcesso(b, `${ID} 10`, pr), /pr_sem_a_entrega/); } finally { chmodSync(arq, 0o644); }
    assert.match(msg, new RegExp(`plano de [^ ]*\\.git/worktrees/${nome} ilegível: só o plano\\.json prova`), msg);
  }
});

test('encerrar-prazo-da-procura-e-o-que-resta: com 1,5 s sobrando para a procura o git travado morre em ~1,5 s: recebe o que resta do prazo do comando, não 1 s de teto nem um quarto (T9cp)', async () => {
  const m = mundo();
  secundario(m); solto(m);
  const travado = gitTravadoContado(40);
  const gh = () => ({ status: 1, stdout: '', stderr: 'gh nao deve ser chamado' });
  const pathAntes = process.env.PATH;
  esquecerWorktrees();
  process.env.PATH = `${travado.dir}:${pathAntes}`;
  let r;
  try { r = await encerrarEntrega(m.raiz, `${ID} 10`, 'S-dono', { ...RESTA(1500), gh, ghProva: gh }); } finally { process.env.PATH = pathAntes; esquecerWorktrees(); definirPrazoGit(); }
  assert.equal(r.erro, 'entrega_inexistente', JSON.stringify(r));
  provaPrazoRecebido(travado, 1500);
});

test('sombra-registrar-toda-recusa-do-plano-leva-o-aviso: 2 checkouts e, depois do perguntar, o plano da raiz fora de JSON, fora da forma ou de outra entrega ⇒ o registrar recusa plano_invalido com o aviso na mensagem, 1 cena por recusa (T9da, T9db, T9dc)', () => {
  const m = mundo();
  const b1 = secundario(m, ID, 'a'); secundario(m, ID, 'c');
  plano(m.raiz, ID, TASKS('T1'));
  const pe = cli(SCRIPT_SOMBRA, ['perguntar', '--task', 'T1', '--pergunta', 'registrar?', '--entrega', ID], b1);
  assert.equal(pe.rc, 0, JSON.stringify(pe.j));
  const arqResposta = join(m.base, 'resposta.json');
  writeFileSync(arqResposta, JSON.stringify({ resposta: 'R curta', texto: 'texto inteiro da resposta', pergunta_enviesada: false, fontes: ['docs/spec.md:1'] }));
  const planoArq = join(dirDe(m.raiz, ID), 'plano.json');
  const original = readFileSync(planoArq, 'utf8');
  for (const [rotulo, texto] of [['json', '{ torto'], ['forma', `{"entrega":"${ID}","tasks":"x"}`], ['entrega', original.replace(ID, OUTRA)]]) {
    writeFileSync(planoArq, texto);
    const rr = cli(SCRIPT_SOMBRA, ['registrar', pe.j.hash, arqResposta, '--entrega', ID], b1);
    assert.equal(rr.j.erro, 'plano_invalido', `${rotulo}: ${JSON.stringify(rr.j)}`);
    assert.match(String(rr.j.mensagem), /2 checkouts/, `${rotulo}: ${JSON.stringify(rr.j)}`);
  }
});

test('encerrar-conteudo-a-reserva-cai-depois-da-prova: depois da prova a procura das outras entregas só deixa a folga da gravação (1,5 s), não a da prova (3,5 s): com o relógio de mentira e 1,6 s sobrando, a procura (git, por um `HEAD` solto) roda com o que resta, 0,1 s, e a prova pelo conteúdo encerra; com a reserva da prova ela nem roda (T9cc)', async () => {
  const cena = async () => {
    const m = mundo();
    const c = secundario(m, OUTRA, 'c'); solto(m);
    plano(m.raiz, ID, [{ id: 'T1', arquivos: ['src/comum.ts'] }]);
    plano(c, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }]);
    mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    const pr = perderAPr(m.raiz, { pr: { 'src/comum.ts': 'comum\n' } });
    const rel = relogio();
    const travado = gitTravadoContado(40);
    const pathAntes = process.env.PATH;
    esquecerWorktrees();
    process.env.PATH = `${travado.dir}:${pathAntes}`;
    let r;
    try {
      r = await encerrarEntrega(m.raiz, `${ID} 10`, 'S-dono', {
        agora: rel.agora,
        prazoMs: 6500,
        ghProva: () => { rel.avanca(0.7); return { status: 0, stdout: JSON.stringify(prJson(10, pr, { mergedAt: pr.mergedAt })), stderr: '' }; },
        git: (args, cwd) => { rel.avanca(0.7); return spawnSync(GIT_REAL, args, { cwd, encoding: 'utf8', timeout: 20_000, maxBuffer: 8 * 1024 * 1024 }); },
      });
    } finally { process.env.PATH = pathAntes; esquecerWorktrees(); definirPrazoGit(); }
    return { m, r, travado };
  };
  const { m, r, travado } = await cena();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(encerradas(m.raiz, ID).length, 1);
  assert.equal(travado.mortes().length, 1, 'a procura das outras foi ao git (travado) 1 vez, com o que sobrava depois da prova');
  assert.ok(travado.mortes()[0] <= 3, `o git recebeu ~${travado.mortes()[0] / 10} s: depois da prova sobrava só 0,1 s`);
  assert.match(r.aviso_plano, /o git não achou o checkout da entrega/);
});

test('encerrar-autor-tira-do-prazo-do-comando: o git do autor (config user.email) recebe o que resta do prazo (0,3 s), não 1 s: o git travado nele morre cedo e o autor vira `desconhecido` sem recusar (T9cw)', async () => {
  const m = mundo();
  plano(m.raiz, ID, TASKS('T1'));
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  const dir = tmp('leitores-git-autor-');
  const mortes = join(dir, 'mortes.log');
  writeFileSync(join(dir, 'git'), `#!/bin/sh\nfor a in "$@"; do case "$a" in\nconfig)\n  n=0\n  trap 'echo $n >> "${mortes}"; exit 143' TERM\n  while [ "$n" -lt 15 ]; do sleep 0.1 & wait $!; n=$((n+1)); done\n  echo $n >> "${mortes}"; exit 1;;\nesac; done\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  const rel = relogio();
  const pathAntes = process.env.PATH;
  esquecerWorktrees();
  process.env.PATH = `${dir}:${pathAntes}`;
  let r;
  try {
    r = await encerrarEntrega(m.raiz, `${ID} 10`, 'S-dono', {
      agora: rel.agora,
      prazoMs: 2100,
      ghProva: () => { rel.avanca(0.6); return { status: 0, stdout: JSON.stringify(prJson(10, pr)), stderr: '' }; },
      git: (args, cwd) => { rel.avanca(0.6); return spawnSync(GIT_REAL, args, { cwd, encoding: 'utf8', timeout: 20_000, maxBuffer: 8 * 1024 * 1024 }); },
    });
  } finally { process.env.PATH = pathAntes; esquecerWorktrees(); definirPrazoGit(); }
  assert.equal(r.ok, true, JSON.stringify(r));
  const mortes2 = existsSync(mortes) ? readFileSync(mortes, 'utf8').trim().split('\n').filter(Boolean).map(Number) : [];
  assert.ok(mortes2.length >= 1, 'o git do autor travado foi usado');
  assert.ok(mortes2[0] <= 4, `o git do autor recebeu ~${mortes2[0] / 10} s: o prazo do comando só deixava 0,3 s`);
});

test('encerrar-prova-mede-pelo-relogio-injetado: a prova e a procura leem o mesmo relógio: com cada chamada da prova gastando 4 s de mentira o orçamento de 6 s acaba na 2ª e a prova recusa pr_nao_conferido, sem gravar (T9cx)', async () => {
  const m = mundo();
  plano(m.raiz, ID, TASKS('T1'));
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  const rel = relogio();
  const r = await encerrarEntrega(m.raiz, `${ID} 10`, 'S-dono', {
    agora: rel.agora,
    ghProva: () => { rel.avanca(4); return { status: 0, stdout: JSON.stringify(prJson(10, pr)), stderr: '' }; },
    git: (args, cwd) => { rel.avanca(4); return spawnSync(GIT_REAL, args, { cwd, encoding: 'utf8', timeout: 20_000 }); },
  });
  assert.equal(r.erro, 'pr_nao_conferido', JSON.stringify(r));
  assert.match(r.mensagem, /orçamento de tempo da prova/);
  assert.equal(encerradas(m.raiz, ID).length, 0);
});

test('encerrar-lote-diario-sem-plano-na-raiz-leva-o-aviso: entrega com diário e sem plano.json na raiz, em 2 checkouts, num lote: com o plano.json dela na PR a procura nem roda (nenhum aviso); sem ele a procura roda depois da prova e o aviso dos 2 checkouts vai em `aviso_plano` (e em "Aviso do plano" na resposta), sem `mensagem` (T9af, T9bj2)', async () => {
  const cena = (planoNaPr) => {
    const m = mundo();
    secundario(m, ID, 'a'); secundario(m, ID, 'c');
    plano(m.raiz, OUTRA, TASKS('T1'), { commitar: false });
    ev(m.raiz, ID, 'task.iniciada', { task: 'T1', papel: 'implementador' });
    const pr = squash(m.raiz, [...(planoNaPr ? [`.harness/entregas/${ID}/plano.json`] : []), `src/${OUTRA}-T1.ts`, `src/${ID}-T1.ts`]);
    rmSync(join(dirDe(m.raiz, ID), 'plano.json'), { force: true }); // a PR trouxe o plano.json; o checkout da raiz não o tem
    return { m, pr };
  };
  { // plano.json da PR: a procura não roda
    const { m, pr } = cena(true);
    const r = await encerrarEntrega(m.raiz, `${ID},${OUTRA} 10`, 'S-dono', { ghProva: () => ({ status: 0, stdout: JSON.stringify(prJson(10, pr)), stderr: '' }) });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.aviso_plano, undefined, 'plano.json na PR: o plano de ID não foi procurado');
  }
  { // sem plano.json na PR: o plano de ID (que está em 2 checkouts, e em nenhum com plano) é procurado depois da prova e o aviso sai, mas nada prova ID: pr_sem_a_entrega com o aviso
    const { m, pr } = cena(false);
    const r = await encerrarEntrega(m.raiz, `${ID},${OUTRA} 10`, 'S-dono', { ghProva: () => ({ status: 0, stdout: JSON.stringify(prJson(10, pr)), stderr: '' }) });
    assert.equal(r.erro, 'pr_sem_a_entrega', JSON.stringify(r));
    assert.match(String(r.mensagem), /aviso do plano: .*2 checkouts/);
    assert.equal(encerradas(m.raiz, ID).length, 0);
  }
  { // entrega sem diário (pasta vazia), sem plano em lugar nenhum e em 2 checkouts, num lote: a recusa de hoje leva o aviso da procura (o plano dela é lido antes da prova)
    const m = mundo();
    secundario(m, ID, 'a'); secundario(m, ID, 'c');
    mkdirSync(dirDe(m.raiz, ID), { recursive: true });
    plano(m.raiz, OUTRA, TASKS('T1'));
    const pr = squash(m.raiz, [`src/${OUTRA}-T1.ts`]);
    const r = await encerrarEntrega(m.raiz, `${ID},${OUTRA} 10`, 'S-dono', { ghProva: () => ({ status: 0, stdout: JSON.stringify(prJson(10, pr)), stderr: '' }) });
    assert.equal(r.erro, 'diario_invalido', JSON.stringify(r));
    assert.match(String(r.mensagem), /aviso do plano: .*2 checkouts/);
  }
  { // pelo hook: a frase ao dono da recusa leva o aviso
    const { m, pr } = cena(false);
    const razao = bloqueou(hook(m.raiz, `${ID},${OUTRA} 10`, { gh: ghFalso({ 10: prJson(10, pr) }) }), /pr_sem_a_entrega/);
    assert.match(razao, /aviso do plano: .*2 checkouts/);
    assert.equal(encerradas(m.raiz, OUTRA).length, 0);
  }
});

/** Relógio de mentira preso ao git do PATH: cada chamada de git do PATH (o contexto, a leitura do config da procura, o autor) gasta `custoMs` do relógio, sem dormir; a prova (gh e git injetados) não gasta. */
const relogioDoGit = (log, custoMs) => () => 1_000_000 + custoMs * log.chamadas().length;

test('encerrar-acerto-o-prazo-nao-recomeca: o acerto de 1 entrega gasta de 1 só prazo do comando, contado da entrada: o git do contexto (do PATH, 0,9 s cada de relógio) tira do que a prova recebe; o gh recebe só o que resta (RV7) (T9cf)', async () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  const log = gitComAtraso(0);
  const tempos = [];
  const pathAntes = process.env.PATH;
  esquecerWorktrees();
  process.env.PATH = `${log.dir}:${pathAntes}`;
  let r;
  try {
    r = await encerrarEntrega(m.raiz, `${ID} 10`, 'S-dono', { agora: relogioDoGit(log, 900), ghProva: (_n, _c, t) => { tempos.push(t); return { status: 0, stdout: JSON.stringify(prJson(10, pr)), stderr: '' }; }, git: (args, cwd) => spawnSync(GIT_REAL, args, { cwd, encoding: 'utf8', timeout: 20_000 }) });
  } finally { process.env.PATH = pathAntes; esquecerWorktrees(); definirPrazoGit(); }
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(tempos.length, 1, 'o gh da prova foi usado');
  assert.ok(log.chamadas().length >= 4, `o git do PATH gastou o relógio: ${log.chamadas().join(' | ')}`);
  assert.ok(tempos[0] > 0 && tempos[0] <= 1000, `o gh recebeu ${tempos[0]} ms: o prazo de 8,5 s menos o que o git do contexto e da procura gastaram menos 1,5 s da gravação`);
});

test('encerrar-lote-o-prazo-nao-recomeca: o lote também gasta de 1 só prazo do comando, contado da entrada: o git do contexto tira do que a prova recebe (RV8)', async () => {
  const m = mundo();
  const ids = ['GM-30', 'GM-31'];
  for (const id of ids) { const b = secundario(m, id, 'z'); plano(b, id, TASKS('T1')); }
  const pr = squash(m.raiz, ids.map((id) => `src/${id}-T1.ts`));
  const log = gitComAtraso(0);
  const tempos = [];
  const pathAntes = process.env.PATH;
  esquecerWorktrees();
  process.env.PATH = `${log.dir}:${pathAntes}`;
  let r;
  try {
    r = await encerrarEntrega(m.raiz, `${ids.join(',')} 10`, 'S-dono', { agora: relogioDoGit(log, 1100), ghProva: (_n, _c, t) => { tempos.push(t); return { status: 0, stdout: JSON.stringify(prJson(10, pr)), stderr: '' }; }, git: (args, cwd) => spawnSync(GIT_REAL, args, { cwd, encoding: 'utf8', timeout: 20_000 }) });
  } finally { process.env.PATH = pathAntes; esquecerWorktrees(); definirPrazoGit(); }
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(tempos.length, 1, 'o gh da prova foi usado');
  assert.ok(tempos[0] > 0 && tempos[0] <= 1000, `o gh recebeu ${tempos[0]} ms: o prazo de 8,5 s menos o que o git do contexto e da procura gastaram menos 1,5 s da gravação`);
});

// ───────────── GM-37 T9 c2 r2: a procura do checkout por arquivo (HEAD e registro), sem git a mais ─────────────

/** `git` falso que falha na `vez`-ésima chamada que cita `verbo` (as outras vão ao git real) e registra cada chamada. */
function gitFalhaNaVez(verbo, vez) {
  const dir = tmp('leitores-git-vez-');
  const log = join(dir, 'chamadas.log');
  const cont = join(dir, 'n');
  writeFileSync(join(dir, 'git'), `#!/bin/sh\necho "$@" >> "${log}"\nfor a in "$@"; do case "$a" in\n${verbo})\n  n=$(cat "${cont}" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "${cont}"\n  if [ "$n" -eq ${vez} ]; then echo "git falso: ${verbo} ${vez}" >&2; exit 1; fi;;\nesac; done\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  return { dir, chamadas: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []) };
}
const contarVerbo = (git, verbo) => git.chamadas().map(verboDe).filter((v) => v === verbo).length;

/** O acerto de ID com a pasta ausente na raiz e o plano só no checkout `b` (a branch da entrega), mais o que `montar(m, b)` acrescentar; o hook roda com o git que registra. */
function acertoNoSecundario(montar, { gitDir, depois } = {}) {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  montar?.(m, b);
  const pr = squash(m.raiz, [`src/${ID}-T1.ts`]);
  depois?.(m);
  const git = gitDir ?? gitComAtraso(0);
  const r = hook(m.raiz, `${ID} 10`, { gh: ghFalso({ 10: prJson(10, pr) }), pathExtra: [git.dir] });
  return { m, r, git };
}

test('encerrar-head-solto-vai-ao-git-e-acha: o `HEAD` de um checkout que não diz a branch (solto) manda a procura ao git: 1 `worktree list`, o plano do secundário da entrega é achado e o acerto encerra; com todos os `HEAD` em branch o `worktree list` nem roda (T9dh, T9di)', () => {
  const sem = acertoNoSecundario(null);
  passou(sem.r);
  assert.equal(encerradas(sem.m.raiz, ID).length, 1);
  assert.equal(contarVerbo(sem.git, 'worktree'), 0, 'por arquivo: nenhum worktree list');
  const solta = acertoNoSecundario((m) => solto(m));
  passou(solta.r);
  assert.equal(encerradas(solta.m.raiz, ID).length, 1, 'o git achou o secundário da entrega');
  assert.equal(contarVerbo(solta.git, 'worktree'), 1, solta.git.chamadas().join(' | '));
  assert.equal(contarVerbo(solta.git, 'for-each-ref'), 2, 'a leitura do config é a do git (cache do módulo de T2), 1 a mais que a 2.9.0: a procura por arquivo não leu antes de decidir');
});

test('encerrar-head-que-nao-e-branch-vai-ao-git: o `HEAD` de um secundário que é `.invalid` (reftable), ref fora de refs/heads, grande demais, ilegível ou o do PRINCIPAL solto ⇒ a procura pergunta ao git (1 `worktree list`) em vez de decidir por arquivo (T9dj, T9dk, T9dl, T9dm)', { skip: SEM_PERMISSAO }, () => {
  const casos = {
    '.invalid': (m, outro) => writeFileSync(join(m.raiz, '.git', 'worktrees', outro, 'HEAD'), 'ref: refs/heads/.invalid\n'),
    'ref fora de refs/heads': (m, outro) => writeFileSync(join(m.raiz, '.git', 'worktrees', outro, 'HEAD'), 'ref: refs/remotes/origin/main\n'),
    'maior que o limite': (m, outro) => writeFileSync(join(m.raiz, '.git', 'worktrees', outro, 'HEAD'), `ref: refs/heads/${'x'.repeat(2000)}\n`),
    ilegível: (m, outro) => chmodSync(join(m.raiz, '.git', 'worktrees', outro, 'HEAD'), 0o000),
  };
  for (const [nome, estraga] of Object.entries(casos)) {
    let outro;
    const { m, git } = acertoNoSecundario((mm) => { solto(mm); outro = readdirSync(join(mm.raiz, '.git', 'worktrees')).find((n) => /solto/.test(n)); estraga(mm, outro); });
    try { assert.equal(contarVerbo(git, 'worktree'), 1, `${nome}: ${git.chamadas().join(' | ')}`); } finally { try { chmodSync(join(m.raiz, '.git', 'worktrees', outro, 'HEAD'), 0o644); } catch { /* já se foi */ } }
  }
  { // o HEAD do principal solto: o principal não diz a branch
    const { m, git } = acertoNoSecundario(null, { depois: (mm) => g(mm.raiz, 'checkout', '-q', '--detach') });
    assert.equal(contarVerbo(git, 'worktree'), 1, git.chamadas().join(' | '));
    assert.equal(encerradas(m.raiz, ID).length, 1, 'com o principal solto o git ainda acha o secundário da entrega');
  }
});

test('encerrar-principal-na-branch-da-entrega-vale-primeiro: o principal que carrega a entrega (e um secundário também) ⇒ a pasta é a da raiz principal, como o git decide: com a pasta ausente na raiz a recusa é entrega_inexistente (T9dn)', () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  g(m.raiz, 'checkout', '-q', '-b', `enabler/${ID}-p`);
  const git = gitComAtraso(0);
  const r = hook(m.raiz, `${ID} 10`, { gh: ghFalso({}), pathExtra: [git.dir] });
  bloqueou(r, /entrega_inexistente/);
  assert.equal(contarVerbo(git, 'worktree'), 0);
  assert.equal(encerradas(m.raiz, ID).length, 0);
});

test('encerrar-secundario-de-task-nao-conta: o secundário na branch de task `wt/<entrega>-<task>` não carrega a entrega e não pede a leitura do config (nenhuma chamada de git a mais que a 2.9.0) (T9do)', () => {
  const m = mundo();
  g(m.raiz, 'worktree', 'add', '-q', '-b', `wt/${ID}-T1`, join(m.base, 'wt-t1'));
  const git = gitComAtraso(0);
  const r = hook(m.raiz, `${ID} 10`, { gh: ghFalso({}), pathExtra: [git.dir] });
  bloqueou(r, /entrega_inexistente/);
  assert.equal(contarVerbo(git, 'for-each-ref'), 0, git.chamadas().join(' | '));
  assert.equal(contarVerbo(git, 'worktree'), 0);
});

test('encerrar-id-padrao-do-config-vale: o `fluxo.idPadrao` do config de origin/HEAD (diferente do padrão) decide qual branch carrega a entrega: com `ZZ-\\d+` a branch `enabler/GM-20-b` não é de GM-20 e o plano do secundário não vale; com o padrão vale (T9dp)', () => {
  const cena = (idPadrao) => acertoNoSecundario((m) => {
    if (idPadrao === undefined) return;
    const cfg = JSON.parse(readFileSync(join(m.raiz, 'harness.config.json'), 'utf8'));
    cfg.fluxo = { idPadrao };
    writeFileSync(join(m.raiz, 'harness.config.json'), JSON.stringify(cfg));
    g(m.raiz, 'add', 'harness.config.json'); g(m.raiz, 'commit', '-q', '-m', 'idPadrao'); g(m.raiz, 'push', '-q', 'origin', 'main');
  });
  const padrao = cena(undefined);
  passou(padrao.r);
  const outro = cena('ZZ-\\d+');
  assert.notEqual(outro.r.j?.decision, undefined, outro.r.out);
  assert.match(String(outro.r.j.reason), /entrega_inexistente|diario_invalido/, outro.r.out);
  assert.doesNotMatch(String(outro.r.j.reason), /checkouts/, 'nenhum checkout carrega a entrega: não é o caso dos vários');
  assert.equal(encerradas(outro.m.raiz, ID).length, 0);
});

test('encerrar-config-que-o-git-nao-le-na-procura: o git que não lê o config de origin/HEAD na procura por arquivo não decide o checkout: o comando segue como a 2.9.0 com a causa no aviso e não pergunta de novo, nada gravado (T9dq)', () => {
  const git = gitFalhaNaVez('for-each-ref', 1); // a 1ª leitura é a da procura (a prova só lê depois)
  const { m, r } = acertoNoSecundario(null, { gitDir: git });
  const razao = bloqueou(r, /entrega_inexistente/);
  assert.match(razao, /o git não achou o checkout da entrega \(git não leu refs\/remotes\/origin\/HEAD/);
  assert.equal(contarVerbo(git, 'for-each-ref'), 1, 'a falha não se pergunta de novo');
  assert.equal(encerradas(m.raiz, ID).length, 0);
});

test('encerrar-lote-diario-o-plano-da-pr-prova-sem-procura: o lote com diário na raiz e plano só no secundário, cujo plano.json vem na PR, encerra SEM procurar o plano (as chamadas de git são as da 2.9.0); a que a PR não prova pelo plano.json procura depois da prova (T9dr, T9ds)', () => {
  const cena = (planoNaPr) => {
    const m = mundo();
    const b = secundario(m, 'GM-30', 'z');
    plano(b, 'GM-30', TASKS('T1'));
    plano(m.raiz, 'GM-31', TASKS('T1'));
    ev(m.raiz, 'GM-30', 'task.iniciada', { task: 'T1', papel: 'implementador' });
    const pr = squash(m.raiz, [...(planoNaPr ? ['.harness/entregas/GM-30/plano.json'] : ['src/GM-30-T1.ts']), 'src/GM-31-T1.ts']);
    rmSync(join(dirDe(m.raiz, 'GM-30'), 'plano.json'), { force: true });
    const git = gitComAtraso(0);
    const r = hook(m.raiz, 'GM-30,GM-31 10', { gh: ghFalso({ 10: prJson(10, pr) }), pathExtra: [git.dir] });
    return { m, r, git };
  };
  const comPlanoNaPr = cena(true);
  passou(comPlanoNaPr.r);
  assert.equal(encerradas(comPlanoNaPr.m.raiz, 'GM-30').length, 1);
  assert.deepEqual(comPlanoNaPr.git.chamadas().map(verboDe), ['rev-parse', 'for-each-ref', 'show', 'show', 'cat-file', 'merge-base', 'config'], 'as chamadas de git do hook são as da 2.9.0 (o contexto, o config da prova, a prova e o autor), na mesma ordem')
  assert.equal(contarVerbo(comPlanoNaPr.git, 'for-each-ref'), 1, comPlanoNaPr.git.chamadas().join(' | '));
  const semPlanoNaPr = cena(false);
  passou(semPlanoNaPr.r);
  assert.equal(encerradas(semPlanoNaPr.m.raiz, 'GM-30').length, 1, 'o arquivo do plano dela, achado no secundário depois da prova, prova a entrega');
  assert.equal(contarVerbo(semPlanoNaPr.git, 'for-each-ref'), 2, semPlanoNaPr.git.chamadas().join(' | '));
});

test('encerrar-secundario-apagado-nao-conta: o secundário cuja pasta se apagou (registro do git que sobrou, prunable) não carrega a entrega: com o outro secundário da entrega, o plano dele vale; com a pasta apagada contando seriam 2 checkouts e a recusa (T9dv)', () => {
  const { m, r } = acertoNoSecundario((mm) => { const a = secundario(mm, ID, 'a'); rmSync(a, { recursive: true, force: true }); });
  passou(r);
  assert.equal(encerradas(m.raiz, ID).length, 1);
});

test('encerrar-plano-do-secundario-que-nao-e-arquivo-e-ausente: o plano.json do secundário que é uma pasta não é plano (como o git decide em `dirDoPlano`): o acerto recusa pela pasta sem diário e sem plano, não por plano ilegível (T9dw)', () => {
  const m = mundo();
  const b = secundario(m);
  mkdirSync(join(b, '.harness', 'entregas', ID, 'plano.json'), { recursive: true });
  const razao = bloqueou(hook(m.raiz, `${ID} 10`, { gh: ghFalso({}) }), /diario_invalido/);
  assert.doesNotMatch(razao, /plano_invalido|ilegível/);
});

test('encerrar-lote-diario-plano-do-secundario-que-nao-se-le: o plano que só o secundário tem e que não se lê recusa plano_invalido a entrega que dele precisa (a PR não traz o plano.json dela); se a PR traz o plano.json dela o plano nem é lido e o lote encerra (T9dx, T9ds)', () => {
  const cena = (planoNaPr) => {
    const m = mundo();
    const b = secundario(m, 'GM-30', 'z');
    escrever(b, '.harness/entregas/GM-30/plano.json', '{ torto');
    plano(m.raiz, 'GM-31', TASKS('T1'));
    ev(m.raiz, 'GM-30', 'task.iniciada', { task: 'T1', papel: 'implementador' });
    const pr = squash(m.raiz, [...(planoNaPr ? ['.harness/entregas/GM-30/plano.json'] : ['src/GM-30-T1.ts']), 'src/GM-31-T1.ts']);
    rmSync(join(dirDe(m.raiz, 'GM-30'), 'plano.json'), { force: true });
    return { m, r: hook(m.raiz, 'GM-30,GM-31 10', { gh: ghFalso({ 10: prJson(10, pr) }) }) };
  };
  const sem = cena(false);
  bloqueou(sem.r, /plano_invalido/);
  assert.equal(encerradas(sem.m.raiz, 'GM-31').length, 0, 'nada gravado');
  const com = cena(true);
  passou(com.r);
  assert.equal(encerradas(com.m.raiz, 'GM-30').length, 1);
});

test('encerrar-lote-pulada-sem-necessidade-nao-procura: a entrega pulada (já encerrada por este PR), sem plano na raiz e em 2 checkouts, só é procurada se alguma do lote precisar do plano: com o plano.json da PR provando a outra, as chamadas de git são as da 2.9.0 (T9dy)', () => {
  const m = mundo();
  const b = secundario(m, 'GM-30', 'z');
  plano(b, 'GM-30', TASKS('T1'));
  secundario(m, 'GM-31', 'a'); secundario(m, 'GM-31', 'c');
  ev(m.raiz, 'GM-30', 'task.iniciada', { task: 'T1', papel: 'implementador' });
  ev(m.raiz, 'GM-31', 'entrega.encerrada', { entrega: 'GM-31', pr: 10, via: 'dono', mergeado_em: MERGED_AT });
  const pr = squash(m.raiz, ['.harness/entregas/GM-30/plano.json']);
  rmSync(join(dirDe(m.raiz, 'GM-30'), 'plano.json'), { force: true });
  const git = gitComAtraso(0);
  passou(hook(m.raiz, 'GM-30,GM-31 10', { gh: ghFalso({ 10: prJson(10, pr) }), pathExtra: [git.dir] }));
  assert.equal(encerradas(m.raiz, 'GM-30').length, 1);
  assert.deepEqual(git.chamadas().map(verboDe), ['rev-parse', 'for-each-ref', 'show', 'show', 'cat-file', 'merge-base', 'config']);
});

test('encerrar-conteudo-o-plano-json-da-pr-nao-procura: na prova pelo conteúdo, com o plano.json da própria entrega entre os arquivos provados, os planos das outras (OUTRA só no secundário) nem são lidos: nenhuma chamada de git a mais que a 2.9.0 (T9dz)', () => {
  const m = mundo();
  const c = secundario(m, OUTRA, 'c');
  plano(c, OUTRA, [{ id: 'T1', arquivos: ['src/outro.ts'] }]);
  mkdirSync(dirDe(m.raiz, ID), { recursive: true });
  const pr = perderAPr(m.raiz, { pr: { [`.harness/entregas/${ID}/plano.json`]: planoTxt(ID, TASKS('T1')) } });
  const git = gitComAtraso(0);
  passou(hook(m.raiz, `${ID} 10`, { gh: ghDaPr(10, pr), pathExtra: [git.dir] }));
  assert.equal(encerradas(m.raiz, ID).length, 1);
  assert.equal(contarVerbo(git, 'for-each-ref'), 1, git.chamadas().join(' | '));
  assert.equal(contarVerbo(git, 'worktree'), 0);
});

test('encerrar-config-sem-prazo-nao-le: sem nada a restar do prazo do comando a procura por arquivo não lê o config de origin/HEAD (git sem prazo próprio): o comando segue como a 2.9.0 com a causa no aviso e nenhuma leitura a mais (T9fe)', async () => {
  const m = mundo();
  const b = secundario(m);
  plano(b, ID, TASKS('T1'));
  const log = gitComAtraso(0);
  const gh = () => ({ status: 1, stdout: '', stderr: 'gh nao deve ser chamado' });
  const pathAntes = process.env.PATH;
  process.env.PATH = `${log.dir}:${pathAntes}`;
  let r;
  try { r = await encerrarEntrega(m.raiz, `${ID} 10`, 'S-dono', { ...RESTA(0), gh, ghProva: gh }); } finally { process.env.PATH = pathAntes; esquecerWorktrees(); definirPrazoGit(); }
  assert.equal(r.erro, 'entrega_inexistente', JSON.stringify(r));
  assert.match(r.mensagem, /prazo do comando/);
  assert.equal(contarVerbo(log, 'for-each-ref'), 0, log.chamadas().join(' | '));
});

// ───────────── executar: a cláusula "em 1, 2b, 2c, 3 e 4 o executar não muda" (RV1) ─────────────

function prontoParaExecutar(m, { noRegistro, doisPlanos = false }) {
  const b = secundario(m);
  plano(m.raiz, ID, TASKS('T1'), { em: IDADE(9) });
  if (doisPlanos) plano(b, ID, [{ id: 'T1', titulo: 'T1 do secundário' }], { em: IDADE(1) });
  registro(noRegistro === 'raiz' ? m.raiz : b, ID);
  diarioPronto(m.raiz, ID, ['T1']);
  return b;
}

test('executar-2b-e-2c-leem-o-registro-na-raiz: com o registro só na RAIZ, o plano só nela (2b) roda o deploy e o plano mais novo no secundário (2c) recusa plano_divergente (GM-38 T1); o registro só no SECUNDÁRIO recusa registro_nao_commitado dizendo onde ele está; nenhuma recusa deixa rastro de deploy (RV1) (T9cn)', async (t) => {
  // um subteste por plano: a queda de um não cala o outro (e o tempo da mutação morta segue perto do basal)
  for (const doisPlanos of [false, true]) await t.test(`executar-2b-e-2c: ${doisPlanos ? '2c' : '2b'}`, () => {
    const rotulo = doisPlanos ? '2c' : '2b';
    { // registro só na raiz: em 2b roda; em 2c o registro da raiz passa e o plano do secundário, mais novo, recusa (REQ-ENT-3)
      const m = mundo();
      const b = prontoParaExecutar(m, { noRegistro: 'raiz', doisPlanos });
      const r = entregaCli('executar', b);
      if (doisPlanos) assert.equal(r.j.erro, 'plano_divergente', `${rotulo}: ${JSON.stringify(r.j)}`);
      else assert.equal(r.j.ok, true, `${rotulo}: ${JSON.stringify(r.j)}`);
      assert.equal(existsSync(join(m.marcas, 'deploy')), !doisPlanos, `${rotulo}: o deploy só rodou em 2b`);
      assert.equal(existsSync(join(m.marcas, 'exec.log')), !doisPlanos, `${rotulo}: nenhum comando do config rodou em 2c`);
    }
    { // registro só no secundário: recusa, sem rastro
      const m = mundo();
      const b = prontoParaExecutar(m, { noRegistro: 'secundario', doisPlanos });
      const r = entregaCli('executar', b);
      assert.equal(r.j.erro, 'registro_nao_commitado', `${rotulo}: ${JSON.stringify(r.j)}`);
      assert.ok(r.j.mensagem.includes(b), `${rotulo}: a mensagem diz em que checkout está o registro: ${r.j.mensagem}`);
      assert.equal(existsSync(join(m.marcas, 'exec.log')), false, `${rotulo}: nenhum comando do config rodou`);
      assert.equal(existsSync(join(m.marcas, 'deploy')), false, `${rotulo}: o deploy não deixou rastro`);
    }
  });
});

