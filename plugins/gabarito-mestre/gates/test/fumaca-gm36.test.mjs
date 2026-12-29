/**
 * Fumaça sem LLM da 2.8.5 (GM-36 T10, REQ-DNO-4, REQ-PNL-3, REQ-TET-3, REQ-SOM-2): quatro caminhos do que a 2.8.5 muda, pelos SCRIPTS REAIS (os hooks `aprovar-spec.mjs`, `responder.mjs` e
 * `comando-dono.mjs`, o `painel.mjs` e o `loop.mjs`), cada um num repositório descartável com remoto bare local, `gh` falso (o de `fixtures/gh-encerramento`, com as PRs da cena em
 * `GH_PRS_EXTRA`) e nenhuma sessão do `claude`. O esperado vem do que a spec manda (REQ-*) e da saída do próprio CLI: o teste só executa o que o `proxima` e os hooks dizem.
 *
 *   fumaca-gm36-aprovar-e-responder     no mesmo repositório: o `/aprovar` sem argumento lista só a entrega em curso e diz "e mais 1 já terminada"; o `/responder`, digitado numa worktree de
 *                                       outra branch, grava a dúvida na entrega dela (o painel a mostrava) e nada na outra
 *   fumaca-gm36-release-ate-o-encerrar  base `main` e a PR da branch só em `next` ⇒ o painel real segue com "merge da release para main" e o aviso, até o dono encerrar com a PR do release;
 *                                       base `next` reescrita depois do release ⇒ o lote do dono prova pelo conteúdo e as entregas saem como entregues
 *   fumaca-gm36-teto-com-total          `sombra.libera_teto` em origin/HEAD, 2 tetos com progresso medido entre eles, task acima de 3 vezes a mediana e abaixo do limite pelo tamanho ⇒
 *                                       o `proxima` oferece à Sombra e traz o total (4); a mesma task com 1 arquivo é freada
 *   volta-2-8-4                         o `loop.mjs` da tag `gabarito-mestre--v2.8.4` lê os diários das fumaças sem `diario_invalido`; e o que a seção "Volta" do CHANGELOG [2.8.5] diz que a 2.8.4 faz, ela faz
 * NÃO COBRE: o `claude` real, o mod (`mod/test`), o `gh` real, o Linux. Sem a tag no clone (o job `gates` do ci.yml não a traz) a `volta-2-8-4` sai como `skip`.
 * Mutações: gates/test/mutacoes/gm36-t10.json. Entra em `npm test`.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';
import { TIPOS_EVENTO } from '../dist/formas.js';
import { freioDaLiberacao, ordenar } from '../dist/loop.js';
import { fecharPendenciasNoDiario } from './_adaptador-helpers.mjs';
import { ambReq, comOrigin, paraAntiga } from './_loop-cli-helpers.mjs';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = join(GATES, '..');
const RAIZ = join(GATES, '..', '..', '..');
const SCRIPTS = join(GATES, 'scripts');
const APROVAR = join(SCRIPTS, 'aprovar-spec.mjs');
const RESPONDER = join(SCRIPTS, 'responder.mjs');
const ENCERRAR = join(SCRIPTS, 'comando-dono.mjs');
const PAINEL = join(SCRIPTS, 'painel.mjs');
const SOMBRA = join(SCRIPTS, 'sombra.mjs');
const GH_FIXTURE = join(GATES, 'test', 'fixtures', 'gh-encerramento');

/** Cada cena roda 1 vez por arquivo, na ordem em que o 1º teste que a pede chega. */
const feitos = new Map();
const uma = (nome, faz) => { if (!feitos.has(nome)) feitos.set(nome, faz()); return feitos.get(nome); };

const limpar = [];
after(() => { for (const d of limpar) { try { rmSync(d, { recursive: true, force: true }); } catch { /* já se foi */ } } });
const tmp = (p) => { const d = realpathSync(mkdtempSync(join(tmpdir(), p))); limpar.push(d); return d; };
const g = (dir, ...a) => execFileSync('git', ['-c', 'user.name=F', '-c', 'user.email=f@example.invalid', '-c', 'user.useConfigOnly=true', '-c', 'commit.gpgsign=false', '-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** O ambiente sem nada do harness: os hooks e o painel leem só o repositório. */
const limpo = (extra = {}) => { const e = { ...process.env }; for (const k of Object.keys(e)) if (/^(GABARITO_|CLAUDE|NODE_TEST)/.test(k)) delete e[k]; return { ...e, ...extra }; };
const json = (txt) => { try { return JSON.parse(String(txt).trim().split('\n').at(-1)); } catch { return null; } };
const iso = (ms) => new Date(ms).toISOString();

/** `diario.append` pelo núcleo, nunca à mão. */
function gravar(pasta, sessao, tipo, dados, ts, agente = 'orquestrador') {
  const r = diario.append(pasta, sessao, { ts, autor: 'f@example.invalid', sessao, agente, tipo, dados });
  assert.ok(r.ok && r.gravado === 'evento', `${tipo}: ${JSON.stringify(r)}`);
}
let relogio = Date.now() - 6 * 3600e3;
const agora = () => iso((relogio += 60_000));
const integrar = (pasta, task) => {
  gravar(pasta, 'loop', 'task.iniciada', { task, papel: 'implementador' }, agora());
  gravar(pasta, 'loop', 'task.concluida', { task, sha: 'a'.repeat(40) }, agora());
  gravar(pasta, 'loop', 'review.veredito', { task, veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }, agora());
  gravar(pasta, 'loop', 'task.integrada', { task, sha: 'b'.repeat(40) }, agora());
};
const bytesDe = (dir) => {
  const out = {};
  const ande = (d, rel) => { for (const n of readdirSync(d).sort()) { const p = join(d, n); if (statSync(p).isDirectory()) ande(p, `${rel}${n}/`); else out[`${rel}${n}`] = readFileSync(p, 'utf8'); } };
  if (existsSync(join(dir, '.harness', 'entregas'))) ande(join(dir, '.harness', 'entregas'), '');
  return out;
};
const eventosDe = (repo, id) => { const l = diario.lerEstrito(join(repo, '.harness', 'entregas', id)); assert.ok(l.ok, JSON.stringify(l)); return l.eventos; };

// ═══ o plugin da 2.8.4, extraído da tag ═══════════════════════════════════════════════════════════════════════════════════════════════

const TAG_2_8_4 = 'gabarito-mestre--v2.8.4';
let velha; // undefined: ainda não extraiu; null: a tag não existe neste clone
/** Hooks, scripts, lib, dist, package.json e os pacotes de nomes (`mod/temas`) da 2.8.4 numa pasta temporária: `{plugin, gates, script(n)}`, ou `null` sem a tag. */
function pluginDa284() {
  if (velha !== undefined) return velha;
  const base = 'plugins/gabarito-mestre';
  const arquivo = spawnSync('git', ['archive', '--format=tar', TAG_2_8_4, `${base}/hooks`, `${base}/mod/temas`, ...['scripts', 'lib', 'dist', 'package.json'].map((x) => `${base}/gates/${x}`)], { cwd: RAIZ, maxBuffer: 256 * 1024 * 1024 });
  if (arquivo.status !== 0) return (velha = null);
  const pasta = tmp('gm36-v284-');
  const tar = spawnSync('tar', ['-x', '-C', pasta], { input: arquivo.stdout });
  const plugin = join(pasta, base);
  return (velha = tar.status === 0 ? { plugin, gates: join(plugin, 'gates'), script: (n) => join(plugin, 'gates', 'scripts', n) } : null);
}

// ═══ 1. o `/aprovar` sem argumento e o `/responder` de outra branch ═══════════════════════════════════════════════════════════════════

const CFG_ORIGIN = { fluxo: { idPadrao: '^[A-Z]+-\\d+$' }, entrega: { politica: 'sob_demanda', base: 'main' } };
const specDe = (id) => `docs/superpowers/specs/2026-01-01-${id}.md`;
/** Repositório com remoto bare, `harness.config.json` no origin, uma spec por entrega (`PBI: <ID>`) e a raiz na branch `branch`. */
function repoBase({ cfg = CFG_ORIGIN, ids = ['GM-50'], branch = 'feat/GM-50-x' } = {}) {
  const base = tmp('gm36-fum-');
  const repo = join(base, 'repo');
  mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main');
  mkdirSync(join(repo, 'docs', 'superpowers', 'specs'), { recursive: true });
  for (const id of ids) writeFileSync(join(repo, specDe(id)), `# Spec ${id}\n\nPBI: ${id}\n\n## A\n`);
  writeFileSync(join(repo, 'harness.config.json'), `${JSON.stringify(cfg)}\n`);
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'base');
  const bare = join(base, 'o.git');
  mkdirSync(bare);
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  g(repo, 'remote', 'add', 'origin', bare); g(repo, 'push', '-q', 'origin', 'main'); g(repo, 'remote', 'set-head', 'origin', 'main');
  g(repo, 'checkout', '-q', '-b', branch);
  return repo;
}
const pastaDe = (repo, id) => join(repo, '.harness', 'entregas', id);
function planoDaEntrega(repo, id, tasks) {
  mkdirSync(pastaDe(repo, id), { recursive: true });
  writeFileSync(join(pastaDe(repo, id), 'plano.json'), JSON.stringify({ entrega: id, spec: specDe(id), tasks: tasks.map((t, i) => ({ id: t, titulo: `Task ${i + 1}`, deps: [], arquivos: [`src/${id}-${t}.ts`] })) }));
}

/**
 * A cena: a GM-50 em curso (a dúvida é o 1º evento: `loop:1`; T1 integrada, T2 por fazer), a GM-51 terminada (as 2 tasks integradas, spec sem aprovar), a raiz na branch da GM-50,
 * e duas worktrees do mesmo repositório: `outra` (branch sem ID) e `tronco` (a `main`).
 */
function cenaDeAprovarEResponder() {
  const repo = repoBase({ ids: ['GM-50', 'GM-51'] });
  planoDaEntrega(repo, 'GM-50', ['T1', 'T2']);
  planoDaEntrega(repo, 'GM-51', ['T1', 'T2']);
  gravar(pastaDe(repo, 'GM-50'), 'loop', 'nota', { tipo: 'duvida', texto: 'A T2 espera o evento X?', opcoes: ['sim', 'nao'] }, agora());
  integrar(pastaDe(repo, 'GM-50'), 'T1');
  integrar(pastaDe(repo, 'GM-51'), 'T1'); integrar(pastaDe(repo, 'GM-51'), 'T2');
  const outra = join(dirname(repo), 'outra');
  g(repo, 'worktree', 'add', '-q', '-b', 'chore/outra', outra, 'main');
  const tronco = join(dirname(repo), 'tronco');
  g(repo, 'worktree', 'add', '-q', tronco, 'main');
  return { repo, outra, tronco };
}

/** O hook do comando que o dono digita (`UserPromptExpansion`), do script `script`, na pasta `cwd`. */
function hookDoDono(script, comando, args, cwd, { env = limpo(), sessao = 'S-dono' } = {}) {
  const r = spawnSync(process.execPath, [script], { cwd, env, encoding: 'utf8', timeout: 60_000, input: JSON.stringify({ session_id: sessao, cwd, hook_event_name: 'UserPromptExpansion', command_name: `gabarito-mestre:${comando}`, command_args: args, command_source: 'plugin' }) });
  return { rc: r.status, j: json(r.stdout), texto: String(json(r.stdout)?.reason ?? json(r.stdout)?.systemMessage ?? ''), out: r.stdout, err: r.stderr };
}
/** `painel.mjs <sub>` real (a 2.8.5 ou, com `script`, a da tag), na pasta `cwd`. */
function painel(cwd, sub = 'estado', { env = limpo(), script = PAINEL, entrada = '' } = {}) {
  const r = spawnSync(process.execPath, [script, sub, ...(entrada === '' ? [] : ['--agentes'])], { cwd, env, encoding: 'utf8', timeout: 60_000, input: entrada, maxBuffer: 64 * 1024 * 1024 });
  const j = json(r.stdout);
  return { rc: r.status, j, avisos: j?.avisos ?? [], estado: j?.estado ?? null, out: r.stdout, err: r.stderr };
}

const aprovarEResponder = () => {
  const c = cenaDeAprovarEResponder();
  const o = { ...c };
  // o painel real, na branch da GM-50: a pergunta que o dono vê
  o.pergunta = painel(c.repo).estado?.pergunta ?? null;
  // o `/responder` digitado na worktree de OUTRA branch (sem ID): a dúvida da GM-50 é gravada na GM-50
  const antes51 = JSON.stringify(eventosDe(c.repo, 'GM-51'));
  o.resposta = hookDoDono(RESPONDER, 'responder', 'loop:1 2', c.outra);
  o.respostasDaGm50 = eventosDe(c.repo, 'GM-50').filter((e) => e.tipo === 'dono.resposta').map((e) => e.dados);
  o.gm51Intacta = JSON.stringify(eventosDe(c.repo, 'GM-51')) === antes51;
  // o `/aprovar` sem argumento, na worktree da `main` (nenhuma entrega na branch)
  const bytes = bytesDe(c.repo);
  o.aprovar = hookDoDono(APROVAR, 'aprovar', '', c.tronco);
  o.aprovarNaoGravou = JSON.stringify(bytesDe(c.repo)) === JSON.stringify(bytes);
  return o;
};

test('fumaca-gm36-aprovar-e-responder: pelos hooks reais, no mesmo repositório, o `/aprovar` sem argumento lista só a entrega em curso e diz quantas terminadas ficaram de fora; o `/responder` de outra branch grava a dúvida que o painel mostrava na entrega dela e em nenhuma outra', () => {
  const o = uma('aprovar-e-responder', aprovarEResponder);
  // o painel mostrava a dúvida da GM-50
  assert.equal(o.pergunta?.id, 'loop:1', `o painel não mostra a dúvida: ${JSON.stringify(o.pergunta)}`);
  assert.match(String(o.pergunta.texto ?? o.pergunta.pergunta ?? JSON.stringify(o.pergunta)), /A T2 espera o evento X\?/);
  // o `/responder` da worktree de outra branch: gravou na GM-50, diz a entrega e o texto, e a GM-51 não recebeu nada
  assert.equal(o.resposta.rc, 0, o.resposta.err);
  assert.notEqual(o.resposta.j?.decision, 'block', o.resposta.out);
  assert.match(o.resposta.texto, /na GM-50/);
  assert.match(o.resposta.texto, /A T2 espera o evento X\?/);
  assert.deepEqual(o.respostasDaGm50, [{ pergunta: 'loop:1', opcao: 2, rotulo: 'nao' }]);
  assert.equal(o.gm51Intacta, true, 'a GM-51 não recebe nada');
  // o `/aprovar` sem argumento: a GM-50 na lista, a GM-51 só na conta, nada gravado
  assert.equal(o.aprovar.rc, 0, o.aprovar.err);
  assert.equal(o.aprovar.j?.decision, 'block', o.aprovar.out);
  assert.match(o.aprovar.texto, /entrega_nao_inferida/);
  assert.ok(o.aprovar.texto.endsWith('entregas sem spec aprovada: GM-50 (/gabarito-mestre:aprovar GM-50), e mais 1 já terminada'), o.aprovar.texto);
  assert.doesNotMatch(o.aprovar.texto, /aprovar GM-51/, 'a terminada não entra na lista');
  assert.equal(o.aprovarNaoGravou, true, 'a recusa não grava nada');
});

// ═══ 2. do merge da release até o `/encerrar` ═══════════════════════════════════════════════════════════════════════════════════════

/** O `gh` falso do repositório (`fixtures/gh-encerramento`, que responde `pr list|view` pelas PRs de `GH_PRS_EXTRA`) na frente do PATH. */
const comGh = (prs, extra = {}) => limpo({ PATH: `${GH_FIXTURE}:${process.env.PATH}`, GH_PRS_EXTRA: JSON.stringify(prs), ...extra });
const MERGE_DA_RELEASE = 'merge da release para main';

/** A GM-50 com a base `main`, as 2 tasks integradas e o registro feito, na branch da entrega, com origin. */
function entregaPronta() {
  const repo = repoBase();
  planoDaEntrega(repo, 'GM-50', ['T1', 'T2']);
  const sha = execFileSync('shasum', ['-a', '256', join(repo, specDe('GM-50'))], { encoding: 'utf8' }).slice(0, 64);
  gravar(pastaDe(repo, 'GM-50'), 'loop', 'spec.aprovada', { spec: specDe('GM-50'), sha256: sha }, agora());
  integrar(pastaDe(repo, 'GM-50'), 'T1'); integrar(pastaDe(repo, 'GM-50'), 'T2');
  fecharPendenciasNoDiario(pastaDe(repo, 'GM-50'), JSON.parse(readFileSync(join(pastaDe(repo, 'GM-50'), 'plano.json'), 'utf8')));
  writeFileSync(join(pastaDe(repo, 'GM-50'), 'registro.md'), 'registro\n');
  g(repo, 'add', '-f', '.harness/entregas/GM-50/registro.md'); g(repo, 'commit', '-q', '-m', 'registro');
  return repo;
}
/** O que o dono vê no painel real: os itens do DEPENDE, a entrega entregue e os avisos de PR. */
const vista = (p) => ({ id: p.estado?.id ?? null, fase: p.estado?.fase ?? null, ok: p.rc === 0 && p.j?.ok === true, depende: (p.estado?.depende ?? []).map((d) => d.motivo), entregue: p.estado?.entregue?.id ?? null, avisos: p.avisos.filter((a) => /PR #|entrou em/.test(a)) });
const medir = (repo, env, script = PAINEL) => painel(repo, 'medir', { env, script, entrada: JSON.stringify({ session_id: 'sess-1', agentes: [] }) });
const PR_NA_NEXT = { number: 501, state: 'MERGED', baseRefName: 'next', headRefName: 'feat/GM-50-x', title: 'feat(GM-50): x', mergedAt: iso(Date.now() - 3600e3) };
const PR_DO_RELEASE = { number: 502, state: 'MERGED', baseRefName: 'main', headRefName: 'next', title: 'release: 2.8.5 (next → main)', mergedAt: iso(Date.now() - 600e3) };

const releaseAteOEncerrar = () => {
  const repo = entregaPronta();
  const o = { repo };
  // o `medir` só conhece a PR que entrou na `next`; a PR do release (a virada, que não cita a entrega) só existe quando o dono digita o comando
  const m = medir(repo, comGh([PR_NA_NEXT]));
  o.medicao = { rc: m.rc, ok: m.j?.ok };
  o.antesDoEncerrar = vista(painel(repo));
  o.encerrar = hookDoDono(ENCERRAR, 'encerrar', 'GM-50 502', repo, { env: comGh([PR_NA_NEXT, PR_DO_RELEASE]) });
  o.depois = vista(painel(repo));
  o.encerradas = eventosDe(repo, 'GM-50').filter((e) => e.tipo === 'entrega.encerrada').map((e) => e.dados);
  return o;
};

// ── a base `next` reescrita depois do release: o commit do merge da PR sai da `next` e o lote do dono prova pelo conteúdo
const CFG_NEXT = { fluxo: { mapeamento: { FL1: 'docs/cards' }, idPadrao: '^[A-Z]+-\\d+$' }, entrega: { politica: 'sob_demanda', base: 'next' } };
function cardEPlano(repo, id) {
  planoDaEntrega(repo, id, ['T1', 'T2']);
  mkdirSync(join(repo, 'docs', 'cards'), { recursive: true });
  writeFileSync(join(repo, 'docs', 'cards', `${id}.md`), `---\nid: ${id}\nstatus: Revisão e teste\natualizadoEm: 2026-12-20\n---\n# ${id} titulo\n`);
}
/** git com a data de commit fixa: o `--since` da prova lê a do commit. */
function commitarEm(repo, arquivos, msg, em) {
  for (const [c, t] of Object.entries(arquivos)) { mkdirSync(dirname(join(repo, c)), { recursive: true }); writeFileSync(join(repo, c), t); }
  g(repo, 'add', '-A', '--', ...Object.keys(arquivos));
  execFileSync('git', ['-c', 'user.name=F', '-c', 'user.email=f@example.invalid', '-c', 'commit.gpgsign=false', '-C', repo, 'commit', '-q', '-m', msg], { env: { ...process.env, GIT_AUTHOR_DATE: em, GIT_COMMITTER_DATE: em }, stdio: 'pipe' });
  return g(repo, 'rev-parse', 'HEAD');
}
/**
 * A base `next` com 2 entregas sem diário (PBI-1 e PBI-2, o acerto) e a PR 801 em squash na `next`; depois o release a reescreve: a `next` volta para o commit de antes da PR e
 * recebe 1 commit de release com o mesmo conteúdo. O commit da PR deixa de ser ancestral da base e fica só como objeto do clone.
 */
function baseReescrita() {
  const repo = repoBase({ cfg: CFG_NEXT, ids: [], branch: 'next' });
  g(repo, 'push', '-q', 'origin', 'next');
  cardEPlano(repo, 'PBI-1'); cardEPlano(repo, 'PBI-2');
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'cena'); g(repo, 'push', '-q', 'origin', 'next');
  const prEm = iso(Date.now() - 3600e3);
  const conteudo = { 'src/PBI-1-T1.ts': 'a\n', 'src/PBI-2-T2.ts': 'b\n', 'src/outro.ts': 'c\n' };
  const oid = commitarEm(repo, conteudo, 'squash da PR 801', prEm);
  g(repo, 'push', '-q', 'origin', 'next');
  g(repo, 'reset', '-q', '--hard', `${oid}^`);
  commitarEm(repo, conteudo, 'release', iso(Date.now() - 1800e3));
  g(repo, 'push', '-q', '-f', 'origin', 'next');
  assert.throws(() => g(repo, 'merge-base', '--is-ancestor', oid, 'next'), 'a PR saiu da base');
  const pr = { number: 801, state: 'MERGED', baseRefName: 'next', headRefName: 'feat/lote', title: 'feat(PBI-1): lote', mergedAt: prEm, mergeCommit: { oid }, changedFiles: 3, files: Object.keys(conteudo).map((path) => ({ path, additions: 1, deletions: 0 })), commits: [{ oid: 'c'.repeat(40) }] };
  return { repo, pr, oid, conteudo };
}
const linha = (p, id) => p.estado?.projeto?.linhas?.find((x) => x.id === id);

const lote = () => {
  const c = baseReescrita();
  const env = comGh([c.pr]);
  const antes = painel(c.repo);
  const bytes = JSON.stringify(bytesDe(c.repo));
  const o = { ...c, antes: { feitos: antes.estado?.projeto?.totais?.feitos, feita1: linha(antes, 'PBI-1')?.feito } };
  o.encerrar = hookDoDono(ENCERRAR, 'encerrar', 'PBI-1,PBI-2 801 2.8.5', c.repo, { env });
  o.gravou = JSON.stringify(bytesDe(c.repo)) !== bytes;
  o.encerradas = ['PBI-1', 'PBI-2'].map((id) => eventosDe(c.repo, id).filter((e) => e.tipo === 'entrega.encerrada').map((e) => e.dados));
  const depois = painel(c.repo);
  o.depois = { feitos: depois.estado?.projeto?.totais?.feitos, linhas: ['PBI-1', 'PBI-2'].map((id) => linha(depois, id)?.feito) };
  return o;
};

test('fumaca-gm36-release-ate-o-encerrar: base `main` e a PR da branch só em `next` ⇒ o painel real segue com o merge pendente e o aviso, até o dono encerrar com a PR do release; base `next` reescrita ⇒ o lote do dono prova pelo conteúdo e as entregas saem como entregues', () => {
  const o = uma('release', releaseAteOEncerrar);
  assert.deepEqual(o.medicao, { rc: 0, ok: true }, 'o `painel medir` real, com o `gh` falso');
  // a PR só em `next`: o item da release fica, a entrega segue identificada e sai 1 aviso com o comando
  assert.equal(o.antesDoEncerrar.ok, true);
  assert.ok(o.antesDoEncerrar.depende.includes(MERGE_DA_RELEASE), `o painel perdeu o merge da release: ${JSON.stringify(o.antesDoEncerrar)}`);
  assert.equal(o.antesDoEncerrar.entregue, null);
  assert.equal(o.antesDoEncerrar.id, 'GM-50', 'a entrega segue identificada');
  assert.equal(o.antesDoEncerrar.avisos.length, 1, JSON.stringify(o.antesDoEncerrar.avisos));
  assert.match(o.antesDoEncerrar.avisos[0], /PR #501 da entrega GM-50 entrou em next, falta main; depois do merge, rode \/gabarito-mestre:encerrar GM-50 <PR do merge>/);
  // o dono encerra com a PR do release: a entrega sai como entregue, o item e o aviso somem
  assert.equal(o.encerrar.rc, 0, o.encerrar.err);
  assert.notEqual(o.encerrar.j?.decision, 'block', o.encerrar.out);
  assert.deepEqual(o.encerradas.map((d) => [d.entrega, d.pr, d.via]), [['GM-50', 502, 'dono']]);
  assert.equal(o.depois.entregue, 'GM-50');
  assert.deepEqual([o.depois.id, o.depois.fase?.numero], ['', 1], 'encerrada, a entrega sai do painel: o filtro de base não vale mais');
  assert.ok(!o.depois.depende.includes(MERGE_DA_RELEASE), JSON.stringify(o.depois));
  assert.deepEqual(o.depois.avisos, []);
  // base `next` reescrita depois do release
  const l = uma('lote', lote);
  assert.deepEqual(l.antes, { feitos: 0, feita1: false }, 'controle: antes do lote, nenhuma entrega feita');
  assert.equal(l.encerrar.rc, 0, l.encerrar.err);
  assert.notEqual(l.encerrar.j?.decision, 'block', l.encerrar.out);
  assert.match(l.encerrar.texto, /pelo conteúdo \(a base foi reescrita depois do merge: o commit do merge não está nela\)/);
  assert.ok(l.encerrar.texto.includes('PBI-1: src/PBI-1-T1.ts') && l.encerrar.texto.includes('PBI-2: src/PBI-2-T2.ts'), l.encerrar.texto);
  assert.equal(l.gravou, true);
  assert.deepEqual(l.encerradas.map((l) => l.map((d) => [d.entrega, d.pr, d.via])), [[['PBI-1', 801, 'dono']], [['PBI-2', 801, 'dono']]], '1 entrega.encerrada por entrega, a mesma PR');
  assert.deepEqual(l.depois, { feitos: 2, linhas: [true, true] }, 'o painel real conta as 2 como feitas');
});

// ═══ 3. o teto com o total à vista e o freio pelo tamanho ═══════════════════════════════════════════════════════════════════════════

const BOA = { resposta: 'libera mais um ciclo', texto: 'a spec sustenta mais uma rodada', pergunta_enviesada: false, fontes: ['docs/spec.md:3'], libera: true };
const sombra = (amb, args) => {
  const r = spawnSync(process.execPath, [SOMBRA, ...args], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
  return { rc: r.status, j: json(r.stdout), out: `${r.stdout}${r.stderr}` };
};
const T3_ARQUIVOS = ['src/t3.txt', 'src/t3b.txt', 'src/t3c.txt', 'src/t3d.txt'];
const planoDoTeto = (arquivosDaT3) => ({
  entrega: 'GM-10', spec: 'docs/spec.md',
  tasks: [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'], reqs: ['REQ-A-1'] }, { id: 'T2', deps: [], arquivos: ['src/t2.txt'], reqs: ['REQ-B-1'] }, { id: 'T3', deps: [], arquivos: arquivosDaT3, reqs: ['REQ-C-1'] }],
});
/** O tempo da task, como o orçamento o conta: a soma de cada `task.iniciada` até o `task.concluida` (implementador e correção) ou o `review.veredito` (revisor) seguinte. */
function tempoDaTask(eventos, task) {
  let total = 0;
  let aberto = null;
  for (const e of ordenar(eventos).eventos) {
    if (e.dados?.task !== task || !['task.iniciada', 'task.concluida', 'review.veredito', 'task.reaberta'].includes(e.tipo)) continue;
    if (e.tipo === 'task.iniciada') aberto = { ms: Date.parse(e.ts), fecha: e.dados?.papel === 'revisor' ? 'review.veredito' : 'task.concluida' };
    else if (aberto !== null && e.tipo === aberto.fecha) { total += Math.max(0, Date.parse(e.ts) - aberto.ms); aberto = null; } else if (e.tipo === 'task.reaberta') aberto = null;
  }
  return total;
}
/** 1 ciclo da T3 pelo CLI real até o teto: implementador, REPROVADO r1, correção, REPROVADO r2, com o achado de cada review em `linha1` e `linha2` de `src/t3.txt`. */
function cicloAteOTeto(amb, n, linha1, linha2) {
  const ok = (args) => { const r = amb.cli(args); assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`); return r; };
  const review = (r, linha) => { mkdirSync(join(amb.wt('T3'), '.tmp-gabarito'), { recursive: true }); writeFileSync(join(amb.wt('T3'), '.tmp-gabarito', `review-r${r}.md`), `MAJOR src/t3.txt:${linha} achado do ciclo ${n}\n`); };
  if (n === 1) { ok(['abrir', 'T3']); paraAntiga(amb, 'T3'); }
  ok(['iniciar', 'T3', 'implementador']);
  amb.commitNaWt('T3', 'src/t3.txt', `v${n}a\n`);
  ok(['concluir', 'T3']); ok(['iniciar', 'T3', 'revisor']);
  review(1, linha1); ok(['veredito', 'T3', 'REPROVADO', '1', '1', '0']);
  ok(['iniciar', 'T3', 'correcao']);
  amb.commitNaWt('T3', 'src/t3.txt', `v${n}b\n`);
  ok(['concluir', 'T3']); ok(['iniciar', 'T3', 'revisor']);
  review(2, linha2); ok(['veredito', 'T3', 'REPROVADO', '2', '1', '0']);
}

const tetoComTotal = () => {
  const amb = ambReq({ plano: planoDoTeto(T3_ARQUIVOS) });
  comOrigin(amb, { sombra: { libera_teto: true } });
  const o = { amb };
  // o 1º teto: a Sombra decide e libera (o 1º teto dispensa o progresso)
  cicloAteOTeto(amb, 1, 100, 500);
  const p = sombra(amb, ['perguntar', '--task', 'T3', '--libera-teto']);
  assert.equal(p.rc, 0, p.out);
  const f = join(amb.tmpSistema, 'resposta.json');
  writeFileSync(f, JSON.stringify(BOA));
  assert.equal(sombra(amb, ['registrar', p.j.hash, f]).rc, 0);
  const lib = amb.cli(['liberar', 'T3', '--origem', 'sombra', '--hash', p.j.hash]);
  assert.equal(lib.rc, 0, lib.out + lib.err);
  o.noPrimeiroTeto = lib.j; // o 1º teto não traz total
  // o 2º teto: os achados saíram de outro trecho, nenhum no mesmo lugar do ciclo anterior
  cicloAteOTeto(amb, 2, 900, 1300);
  // as 2 integradas que dão a mediana, com o tempo escolhido DEPOIS de medido o da T3: a T3 gasta 7 vezes a mediana (acima de 3× e de 4,5×, abaixo de 4,5 × raiz de 4 = 9×)
  const eventos = amb.eventos();
  o.tempoDaT3 = tempoDaTask(eventos, 'T3');
  const primeiro = Math.min(...eventos.filter((e) => e.dados?.task === 'T3').map((e) => Date.parse(e.ts)));
  const meio = Math.max(1, Math.round(o.tempoDaT3 / 14)); // cada segmento (implementador e revisor) de uma integrada
  o.mediana = 2 * meio;
  for (const [k, t] of [['T1', 0], ['T2', 1]]) {
    const b = primeiro - 3600e3 + t * 60e3;
    const ev = (tipo, dados, ms) => gravar(amb.entregas, 'loop', tipo, dados, iso(b + ms));
    ev('task.iniciada', { task: k, papel: 'implementador' }, 0);
    ev('task.concluida', { task: k, sha: 'a'.repeat(40) }, meio);
    ev('task.iniciada', { task: k, papel: 'revisor' }, meio + 1);
    ev('review.veredito', { task: k, veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }, 2 * meio + 1);
    ev('task.integrada', { task: k, sha: 'b'.repeat(40) }, 2 * meio + 2);
  }
  amb.fechar();
  assert.equal(tempoDaTask(amb.eventos(), 'T1'), o.mediana, 'a mediana semeada é a medida');
  o.proxima = amb.cli(['proxima', '--vivos', '0']);
  o.painel = painel(amb.dir, 'estado', { env: amb.env });
  // a mesma task com 1 arquivo no plano: a oferta é do dono (freada) e o total vem do mesmo jeito
  const planoCom4 = readFileSync(join(amb.entregas, 'plano.json'), 'utf8');
  writeFileSync(join(amb.entregas, 'plano.json'), JSON.stringify(planoDoTeto(['src/t3.txt'])));
  try { o.proximaFreada = amb.cli(['proxima', '--vivos', '0']); } finally { writeFileSync(join(amb.entregas, 'plano.json'), planoCom4); }
  // a mesma task com 1 arquivo (a mediana de arquivos das integradas é 1): o limite é 4,5 vezes a mediana, e ela gastou mais
  const um = planoDoTeto(['src/t3.txt']);
  o.freioComUmArquivo = freioDaLiberacao(um, amb.eventos(), 'T3').freio;
  o.freioComQuatro = freioDaLiberacao(planoDoTeto(T3_ARQUIVOS), amb.eventos(), 'T3').freio;
  return o;
};

test('fumaca-gm36-teto-com-total: com `sombra.libera_teto` em origin/HEAD, 2 tetos com progresso medido entre eles e a task acima de 3 vezes a mediana e abaixo do limite pelo tamanho ⇒ o `proxima` oferece à Sombra e traz o total (4)', () => {
  const o = uma('teto', tetoComTotal);
  assert.equal(o.noPrimeiroTeto.reprovacoes, undefined, 'o 1º teto não mostra total');
  // a cena: a T3 gastou mais de 3 vezes a mediana (o freio antigo a pararia) e menos de 4,5 × raiz(4 arquivos ÷ 1) = 9 vezes
  const razao = o.tempoDaT3 / o.mediana;
  assert.ok(razao > 6 && razao < 8.9, `a T3 gastou ${razao.toFixed(2)} vezes a mediana (${o.tempoDaT3} ms contra ${o.mediana} ms): fora do que a cena precisa`);
  // o `proxima` real: a Sombra decide o teto (a oferta é dela) e o total de reprovações vem na oferta
  assert.equal(o.proxima.rc, 0, o.proxima.out + o.proxima.err);
  const acao = o.proxima.j.acao;
  assert.equal(acao.tipo, 'resolver', JSON.stringify(acao));
  assert.deepEqual([acao.itens[0].tipo, acao.itens[0].responsavel, acao.itens[0].tasks], ['teto', 'sombra', ['T3']]);
  assert.equal(acao.itens[0].liberacao.oferecer, true, JSON.stringify(acao.itens[0].liberacao));
  assert.equal(acao.itens[0].liberacao.reprovacoes, 4, 'R1 e R2 do 1º ciclo, R1 e R2 do 2º');
  assert.equal(acao.itens[0].liberacao.progresso, true, 'o progresso entre os 2 tetos foi medido pelo CLI');
  // freada pelo tamanho (1 arquivo): vai ao dono, e o total vem junto
  const freada = o.proximaFreada.j?.acao;
  assert.deepEqual([freada?.tipo, freada?.motivo, freada?.liberacao?.oferecer, freada?.liberacao?.motivo, freada?.liberacao?.reprovacoes], ['parar', 'teto_rodadas', false, 'orcamento_estourado', 4], JSON.stringify(freada));
  // o painel real mostra o mesmo total na ATENÇÃO
  assert.equal(o.painel.rc, 0, o.painel.err);
  assert.ok((o.painel.estado?.atencao ?? []).includes('T3: 4 reprovações no total'), JSON.stringify(o.painel.estado?.atencao));
  // o tamanho decide: com 4 arquivos não há freio; a mesma task com 1 arquivo gastou mais que 4,5 vezes a mediana e vai ao dono
  assert.equal(o.freioComQuatro, null);
  assert.equal(o.freioComUmArquivo?.motivo, 'orcamento_estourado', JSON.stringify(o.freioComUmArquivo));
});

// ═══ 4. a volta à 2.8.4 ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════

/** Um comando do `loop.mjs` da 2.8.4 sobre o repositório de `dir`. */
function loopDa284(v, dir, env, args) {
  const r = spawnSync(process.execPath, [v.script('loop.mjs'), ...args], { cwd: dir, encoding: 'utf8', env, timeout: 60_000 });
  return { rc: r.status, j: json(r.stdout), saida: `${r.stdout}${r.stderr}` };
}
const daTag = (arquivo) => spawnSync('git', ['show', `${TAG_2_8_4}:plugins/gabarito-mestre/${arquivo}`], { cwd: RAIZ, encoding: 'utf8' }).stdout;

test('volta-2-8-4: o `loop.mjs` da tag da 2.8.4 lê o diário das fumaças sem `diario_invalido`; e o que a seção "Volta" do CHANGELOG diz que a 2.8.4 faz, ela faz', (t) => {
  const v = pluginDa284();
  if (v === null) return t.skip(`a tag ${TAG_2_8_4} não existe neste clone`);
  const teto = uma('teto', tetoComTotal);
  const rel = uma('release', releaseAteOEncerrar);
  const ar = uma('aprovar-e-responder', aprovarEResponder);
  const lt = uma('lote', lote);
  // a 2.8.4 lê os diários que as fumaças da 2.8.5 gravaram: o do teto com o total, o da entrega encerrada pela PR do release e os das 2 entregas encerradas pelo conteúdo
  for (const [nome, dir, env] of [['o teto com o total', teto.amb.dir, teto.amb.env], ['a entrega encerrada pelo release', rel.repo, limpo()], ['a GM-50 respondida de outra branch', ar.repo, limpo()]]) {
    const x = loopDa284(v, dir, env, ['proxima', '--vivos', '0']);
    assert.doesNotMatch(x.saida, /diario_invalido/, `${nome}: diario_invalido na 2.8.4: ${x.saida.slice(0, 300)}`);
    assert.ok(x.j?.acao !== undefined, `${nome}: a 2.8.4 respondeu sem ação: ${x.saida.slice(0, 200)}`);
  }
  const velhoPainelDoLote = painel(lt.repo, 'estado', { script: v.script('painel.mjs') });
  assert.equal(velhoPainelDoLote.j?.ok, true, `a 2.8.4 não leu o diário do acerto: ${velhoPainelDoLote.out.slice(0, 300)}`);
  assert.deepEqual(['PBI-1', 'PBI-2'].map((id) => linha(velhoPainelDoLote, id)?.feito), [true, true], 'a 2.8.4 lê as 2 entregas encerradas pelo conteúdo como feitas');
  // "o reload repetido": a 2.8.4 não tem `recarga.js`, e a trava dela é a memória do módulo
  assert.equal(existsSync(join(v.gates, 'dist', 'recarga.js')), false, 'a 2.8.4 não tem a decisão do reload em gates/dist');
  assert.match(daTag('mod/gabarito.mjs'), /let recargaDaVersao = null;/, 'a trava da 2.8.4 é a memória do módulo');
  // "o painel que não abre quando a 1ª leitura falha"
  assert.doesNotMatch(daTag('mod/painel.mjs'), /abrirNaFalha/, 'a 2.8.4 não abre o painel na falha');
  // "o freio de 3 vezes a mediana" e "o total fora da vista"
  assert.match(daTag('gates/dist/loop.js'), /export const FATOR_ORCAMENTO = 3;/);
  assert.doesNotMatch(daTag('gates/dist/loop.js'), /reprovacoesDaTask/, 'a 2.8.4 não conta o total de reprovações');
  assert.equal(loopDa284(v, teto.amb.dir, teto.amb.env, ['proxima', '--vivos', '0']).j?.acao?.itens?.[0]?.liberacao?.reprovacoes, undefined, 'a 2.8.4 não traz o total no `proxima`');
  // "o `/aprovar` com a lista inteira", na cena do `/aprovar`: a GM-51 terminada entra na lista, e nenhuma conta
  const c1 = cenaDeAprovarEResponder();
  const aprovar = hookDoDono(v.script('aprovar-spec.mjs'), 'aprovar', '', c1.tronco);
  assert.equal(aprovar.j?.decision, 'block', aprovar.out);
  assert.match(aprovar.texto, /GM-50 \(\/gabarito-mestre:aprovar GM-50\), GM-51 \(\/gabarito-mestre:aprovar GM-51\)$/, aprovar.texto);
  // "a recusa do `/responder` fora da branch": nada gravado, a dúvida segue aberta
  const bytes = JSON.stringify(bytesDe(c1.repo));
  const responder = hookDoDono(v.script('responder.mjs'), 'responder', 'loop:1 2', c1.outra);
  assert.equal(responder.j?.decision, 'block', responder.out);
  assert.equal(JSON.stringify(bytesDe(c1.repo)), bytes, 'a 2.8.4 não grava a resposta fora da branch');
  // "o item da release que some quando a PR entrou só em `next`": a 2.8.4 não o mostra
  const c2 = entregaPronta();
  assert.equal(medir(c2, comGh([PR_NA_NEXT]), v.script('painel.mjs')).rc, 0);
  const velhoPainel = vista(painel(c2, 'estado', { script: v.script('painel.mjs') }));
  assert.ok(!velhoPainel.depende.includes(MERGE_DA_RELEASE), `a 2.8.4 mostrava o merge da release: ${JSON.stringify(velhoPainel)}`);
  // "a recusa do `/encerrar` com a base reescrita": a 2.8.4 recusa a cena do lote com `pr_fora_da_base`
  const c3 = baseReescrita();
  const bytes3 = JSON.stringify(bytesDe(c3.repo));
  const velhoLote = hookDoDono(v.script('comando-dono.mjs'), 'encerrar', 'PBI-1,PBI-2 801 2.8.5', c3.repo, { env: comGh([c3.pr]) });
  assert.equal(velhoLote.j?.decision, 'block', velhoLote.out);
  assert.match(velhoLote.texto, /pr_fora_da_base/);
  assert.equal(JSON.stringify(bytesDe(c3.repo)), bytes3, 'a recusa não grava nada');
  // "o aviso do acerto depois do encerrar": a 2.8.4 não olha a entrega encerrada
  assert.doesNotMatch(daTag('gates/dist/projeto.js'), /if \(!encerrada\(eventos\)\) avisos\.push/);
  // "nenhum evento novo": todo tipo do diário de hoje e dos que as fumaças gravaram existe na 2.8.4
  const formas = daTag('gates/src/formas.ts');
  const gravados = [teto.amb.eventos(), eventosDe(rel.repo, 'GM-50'), eventosDe(ar.repo, 'GM-50'), eventosDe(lt.repo, 'PBI-1')].flat().map((x) => x.tipo);
  // GM-28 T1: os 2 tipos da 2.9.0 saem da conta pelo nome; um 3º tipo novo, sem nome aqui, segue derrubando
  const TIPOS_2_9_0 = ['review.categorias', 'veredito.entrega'];
  for (const tipo of new Set([...TIPOS_EVENTO, ...gravados].filter((t) => !TIPOS_2_9_0.includes(t)))) assert.ok(formas.includes(`'${tipo}'`), `o evento ${tipo} não existe na 2.8.4`);
});
