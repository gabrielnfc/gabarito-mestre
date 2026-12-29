/**
 * GM-35 T18 (REQ-PNL-3, #164, D-G25): o ACERTO e o LOTE do comando do dono `/gabarito-mestre:encerrar`, pelo hook real (`comando-dono.mjs`) e pelo CLI real.
 *   acerto: entrega com plano.json legível e SEM nenhum events.*.jsonl passa a ser aceita; grava o MESMO `entrega.encerrada` via dono de hoje (nenhum campo novo).
 *   lote:   `<entrega>[,<entrega>…] <PR> [<versão>]`, de 2 a 20 ids distintos, tudo ou nada, a PR conferida 1 vez.
 *   prova (acerto sem diário e lote): o gh diz MERGED na base da entrega; o commit do merge é ancestral da base no git local; a PR mudou o plano.json da entrega
 *   ou ao menos 1 caminho dos arquivos do plano dela (lista do gh; com 100 ou mais, git diff do commit do merge).
 * `gh` sempre falso (script em mkdtemp no PATH do subprocesso); git sempre real, em repositório descartável com remoto bare local.
 *
 * MUTAÇÕES (gates/test/mutacoes/gm35-t18.json): T18a acerto sem conferir os arquivos da PR ⇒ acerto-exige-a-entrega-na-pr · T18b lote grava as válidas quando 1 falha ⇒ lote-tudo-ou-nada ·
 * T18c aceita commit fora da base ⇒ acerto-exige-o-merge-na-base · T18d aceita pasta sem plano ⇒ acerto-sem-plano-segue-recusado · T18e o acerto grava task.integrada ⇒ acerto-sem-diario-grava.
 *
 * GM-36 T9 (REQ-PNL-3, D-G28): a BASE REESCRITA depois do release (o commit do merge sai dela) e a resposta que diz o arquivo que provou cada entrega. Testes `encerrar-*`.
 * Aqui o commit do merge fica FORA da base (reset + push forçado para um commit de release) e a prova é pelo conteúdo: o mesmo blob, no mesmo caminho, na linha principal da base
 * (1º pai) depois do merge menos 5 min; só vale o `plano.json` da entrega ou arquivo que nenhum outro plano de `.harness/entregas` cita.
 * MUTAÇÕES (gates/test/mutacoes/gm36-t9.json): T9a caminho sem comparar o conteúdo, T9b sem o --since ⇒ encerrar-base-que-perdeu-a-pr · T9c a lista inteira da PR vale, T9h arquivo comum prova ⇒ encerrar-conteudo-por-entrega ·
 * T9d arquivo vazio vale ⇒ encerrar-prova-fraca-nao-vale · T9e a resposta omite o arquivo ⇒ encerrar-diz-a-prova · T9f -M vira --no-renames ⇒ encerrar-100-com-rename · T9g -m no lugar do 1º pai ⇒ encerrar-hotfix-nao-prova ·
 * T9i só os planos do lote ⇒ encerrar-arquivo-so-dela · mais uma por cláusula (apagado, ilegível, pasta, plano de outra pasta, fetch, linha principal, rename na base, janela de 5 min, pasta só leitura).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { accessSync, constants as fsConstants, mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, rmSync, chmodSync, existsSync, statSync, lstatSync, renameSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as diario from '../dist/diario.js';
import { entregaPublicada, SESSAO_QUALQUER } from '../dist/guarda.js';
import { encerrarEntrega, LIMITES_DA_PROVA } from '../scripts/comando-dono.mjs';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = join(GATES, 'scripts', 'comando-dono.mjs');
const PAINEL = join(GATES, 'scripts', 'painel.mjs');
const LOOP = join(GATES, 'scripts', 'loop.mjs');
const ONBOARDING = join(GATES, 'scripts', 'onboarding.mjs');
const HOOKS_JSON = join(GATES, '..', 'hooks', 'hooks.json');
const SKILL = join(GATES, '..', 'skills', 'encerrar', 'SKILL.md');
const PREFIXO = 'gabarito-mestre:';
const MERGED_AT = '2026-12-20T10:00:00Z';
const USO_NOVO = '/gabarito-mestre:encerrar <entrega>[,<entrega>…] <PR> [<versão>|parcial]';

const limpar = [];
// GM-36 T9 (MINOR): a pasta que um teste deixou sem gravação não pode ficar no TMPDIR; a limpeza falha alto se alguma ficar.
after(() => { for (const d of limpar) { try { chmodSync(d, 0o755); } catch { /* já se foi */ } rmSync(d, { recursive: true, force: true }); assert.equal(existsSync(d), false, `a pasta ${d} não foi removida (sobrou pasta sem permissão de escrita)`); } });
const tmp = (p) => { const d = realpathSync(mkdtempSync(join(tmpdir(), p))); limpar.push(d); return d; };
const g = (dir, ...a) => execFileSync('git', ['-c', 'user.name=F', '-c', 'user.email=f@example.invalid', '-c', 'user.useConfigOnly=true', '-c', 'commit.gpgsign=false', '-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const GIT_REAL = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
const envLimpo = (extra = {}) => { const e = { ...process.env }; delete e.GABARITO_VAGA_TOKEN; delete e.GABARITO_VAGA; return { ...e, ...extra }; };

let relogio = Date.parse('2026-12-11T10:00:00.000Z');
const agora = () => new Date((relogio += 60_000)).toISOString();

// ───────────── repositório, entregas, PRs de 3 formas (squash, merge commit, rebase), gh falso ─────────────

/** Repositório em `main` com remoto bare (origin/main e origin/HEAD existem), `harness.config.json` e a pasta de cards do quadro. */
function repo(config = { fluxo: { mapeamento: { FL1: 'docs/cards' } } }) {
  const dir = tmp('enc-acerto-');
  g(dir, 'init', '-q', '-b', 'main');
  g(dir, 'config', 'user.email', 'dono@teste.local'); g(dir, 'config', 'user.name', 'dono');
  mkdirSync(join(dir, 'docs', 'cards'), { recursive: true });
  writeFileSync(join(dir, 'harness.config.json'), `${JSON.stringify(config)}\n`);
  writeFileSync(join(dir, 'README.md'), 'x\n');
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'base');
  const bare = tmp('enc-origin-');
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  g(dir, 'remote', 'add', 'origin', bare); g(dir, 'push', '-q', 'origin', 'main'); g(dir, 'remote', 'set-head', 'origin', 'main');
  return dir;
}
const dirDe = (dir, id) => join(dir, '.harness', 'entregas', id);
/** Entrega com plano de `n` tasks (T<i> toca `src/<id>-<i>.ts`) e card em `status`; sem diário. */
function entrega(dir, id, n = 3, status = 'Revisão e teste') {
  const d = dirDe(dir, id);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'plano.json'), `${JSON.stringify({ entrega: id, spec: 'docs/spec.md', tasks: Array.from({ length: n }, (_, i) => ({ id: `T${i + 1}`, titulo: `Task ${i + 1}`, deps: [], arquivos: [`src/${id}-${i + 1}.ts`] })) }, null, 2)}\n`);
  writeFileSync(join(dir, 'docs', 'cards', `${id}.md`), `---\nid: ${id}\nstatus: ${status}\natualizadoEm: 2026-12-20\n---\n# ${id} titulo\n`);
  return d;
}
const semear = (dir, id, tipo, dados, sessao = 'loop') => {
  const r = diario.append(dirDe(dir, id), sessao, { ts: agora(), autor: 'f@example.invalid', sessao, agente: 'orquestrador', tipo, dados });
  assert.ok(r.ok && r.gravado === 'evento', `semear ${tipo}: ${JSON.stringify(r)}`);
};
/** Entrega com 100 % no diário (uma por task: iniciada, concluída, revisão aprovada, integrada). */
function entregaFeita(dir, id, n = 3) {
  entrega(dir, id, n);
  for (let i = 1; i <= n; i++) {
    const task = `T${i}`;
    semear(dir, id, 'task.iniciada', { task, papel: 'implementador' }); semear(dir, id, 'task.concluida', { task });
    semear(dir, id, 'task.iniciada', { task, papel: 'revisor' }); semear(dir, id, 'review.veredito', { task, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 });
    semear(dir, id, 'task.integrada', { task });
  }
}
const gravar = (dir, caminhos, msg) => { for (const c of caminhos) { mkdirSync(dirname(join(dir, c)), { recursive: true }); writeFileSync(join(dir, c), `${msg} ${c}\n`); } g(dir, 'add', '--', ...caminhos); g(dir, 'commit', '-q', '-m', msg); return g(dir, 'rev-parse', 'HEAD'); };
/** Squash: 1 commit na main (1 pai). */
function squash(dir, caminhos) { const oid = gravar(dir, caminhos, 'squash'); g(dir, 'push', '-q', 'origin', 'main'); return { oid, caminhos, commits: 1 }; }
/** Merge commit: branch com 1 commit por grupo, `merge --no-ff` na main (2 pais). */
function mergeCommit(dir, grupos) {
  g(dir, 'checkout', '-q', '-b', `pr-${grupos.length}-${Date.now()}`);
  grupos.forEach((c, i) => gravar(dir, c, `parte ${i}`));
  const ramo = g(dir, 'rev-parse', '--abbrev-ref', 'HEAD');
  g(dir, 'checkout', '-q', 'main'); gravar(dir, [`outro/${ramo}.txt`], 'outro na main');
  g(dir, 'merge', '-q', '--no-ff', '-m', 'merge', ramo); g(dir, 'push', '-q', 'origin', 'main');
  return { oid: g(dir, 'rev-parse', 'HEAD'), caminhos: grupos.flat(), commits: grupos.length };
}
/** Rebase: os commits do ramo reaplicados um a um na main (pai único, oids novos); o oid do merge é o último. */
function rebase(dir, grupos) {
  const ramo = `rb-${grupos.length}-${Date.now()}`;
  g(dir, 'checkout', '-q', '-b', ramo);
  grupos.forEach((c, i) => gravar(dir, c, `parte ${i}`));
  g(dir, 'checkout', '-q', 'main'); gravar(dir, [`outro/${ramo}.txt`], 'outro na main');
  g(dir, 'cherry-pick', `${ramo}~${grupos.length}..${ramo}`); g(dir, 'push', '-q', 'origin', 'main');
  return { oid: g(dir, 'rev-parse', 'HEAD'), caminhos: grupos.flat(), commits: grupos.length };
}
const OID = (c) => c.repeat(40);
/** O que `gh pr view <n> --json …` devolve: `files` limitado a 100 (como o gh), `changedFiles` com o total. */
function prJson(numero, pr, { state = 'MERGED', mergedAt = MERGED_AT, base = 'main', semMerge = false, oid = pr?.oid, listados = (pr?.caminhos ?? []).slice(0, 100), changedFiles = (pr?.caminhos ?? []).length } = {}) {
  return { number: numero, state, mergedAt, baseRefName: base, mergeCommit: semMerge ? null : { oid }, changedFiles, files: listados.map((path) => ({ path, additions: 1, deletions: 0 })), commits: Array.from({ length: pr?.commits ?? 1 }, (_, i) => ({ oid: OID('abcdef'[i % 6]) })) };
}
/** `gh` falso (nunca o real): responde `gh pr view <n> …` pelo JSON do número, grava o argv em `args.log`; `dorme` trava. */
function ghFalso(prs = {}, { dorme = false } = {}) {
  const dir = tmp('enc-gh-');
  const log = join(dir, 'args.log');
  for (const [n, j] of Object.entries(prs)) writeFileSync(join(dir, `pr-${n}.json`), JSON.stringify(j));
  const casos = Object.keys(prs).map((n) => `  ${n}) cat "${dir}/pr-${n}.json";;`).join('\n');
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\necho "$@" >> "${log}"\n${dorme ? 'exec sleep 30\n' : ''}[ "$1 $2" = "pr view" ] || exit 2\ncase "$3" in\n${casos}\n  *) exit 1;;\nesac\n`);
  chmodSync(join(dir, 'gh'), 0o755);
  return { dir, log, chamadas: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []) };
}
/** `git` falso na frente do PATH: os subcomandos de prova (por padrão cat-file, merge-base e diff; `travar` troca a lista) travam; o resto vai ao git real. */
function gitTravado(travar = ['cat-file', 'merge-base', 'diff']) {
  const dir = tmp('enc-git-');
  writeFileSync(join(dir, 'git'), `#!/bin/sh\nfor a in "$@"; do case "$a" in ${travar.join('|')}) exec sleep 30;; esac; done\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  return dir;
}
const stdinTui = (dir, comando, args, extra = {}) => ({ session_id: 'S-dono', cwd: dir, hook_event_name: 'UserPromptExpansion', command_name: `${PREFIXO}${comando}`, command_args: args, command_source: 'plugin', ...extra });
/**
 * GM-37 T16 (REQ-GAT-5): a prova da PR tem prazos de parede (gh 3 s, git 1 s, total 6 s, comando 8,5 s) e o `ps`, o `gh` e o `git` demoram mais sob carga; o caso que passa pela prova
 * não pode cair por isso. O hook roda com os prazos do produto trocados por prazos folgados (as opções `ghMs`, `gitMs`, `orcamentoMs` e `prazoMs` que `encerrarEntrega` já aceita): um
 * carregador de módulo troca, SÓ na memória do filho, a chamada de `encerrarEntrega` do hook por uma com essas opções; o arquivo do produto não muda.
 * `prazoPadrao: true` (o caso que PROVA o prazo, ou que prova que o git não é chamado) roda o hook como ele é.
 */
const SEM_PRAZO = Object.freeze({ ghMs: 120_000, gitMs: 120_000, orcamentoMs: 600_000, prazoMs: 600_000 });
const REGISTRO_SEM_PRAZO = (() => {
  const fonte = `export async function load(url, contexto, seguinte) {
  const r = await seguinte(url, contexto);
  if (!url.endsWith('/scripts/comando-dono.mjs')) return r;
  const de = 'encerrarEntrega(cwd, args, sessao)';
  const s = String(r.source);
  if (s.split(de).length !== 2) throw new Error('T16: a chamada de encerrarEntrega no comando do dono mudou');
  return { ...r, source: s.replace(de, 'encerrarEntrega(cwd, args, sessao, JSON.parse(process.env.GM_T16_OPCOES))') };
}
`;
  const pasta = tmp('enc-sem-prazo-');
  const arq = join(pasta, 'registro.mjs');
  writeFileSync(join(pasta, 'carregador.mjs'), fonte);
  writeFileSync(arq, `import { register } from 'node:module';\nregister(${JSON.stringify(pathToFileURL(join(pasta, 'carregador.mjs')).href)});\n`);
  return pathToFileURL(arq).href;
})();
function hook(dir, comando, args, { gh, pathExtra = [], env = {}, extra = {}, prazoPadrao = false } = {}) {
  const PATH = [...pathExtra, ...(gh === undefined ? [] : [gh.dir]), process.env.PATH].join(':');
  const semPrazo = comando === 'encerrar' && !prazoPadrao;
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [...(semPrazo ? ['--import', REGISTRO_SEM_PRAZO] : []), HOOK], { input: JSON.stringify(stdinTui(dir, comando, args, extra)), encoding: 'utf8', cwd: dir, env: envLimpo({ PATH, ...(semPrazo ? { GM_T16_OPCOES: JSON.stringify(SEM_PRAZO) } : {}), ...env }) });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  let j = null; try { j = r.stdout.trim() === '' ? null : JSON.parse(r.stdout); } catch { /* fica null */ }
  return { rc: r.status, j, out: r.stdout, err: r.stderr, ms };
}
const encerrar = (dir, args, gh, opcoes = {}) => hook(dir, 'encerrar', args, { gh, ...opcoes });
function bloqueou(r, causa) {
  assert.equal(r.rc, 0, `hook sai 0: ${r.err}`);
  assert.equal(r.j?.decision, 'block', `block esperado: ${r.out}`);
  assert.match(String(r.j.reason), causa);
  return String(r.j.reason);
}
const passou = (r) => { assert.equal(r.rc, 0, r.err); assert.notEqual(r.j?.decision, 'block', r.out); return String(r.j?.systemMessage); };
/** Todo arquivo e pasta do diário (conteúdo): 0 bytes novos e nenhuma pasta nascida. */
function todos(dir) {
  const raiz = join(dir, '.harness', 'entregas');
  if (!existsSync(raiz)) return {};
  const o = {};
  for (const rel of readdirSync(raiz, { recursive: true }).map(String).sort()) { const abs = join(raiz, rel); o[rel] = statSync(abs).isDirectory() ? '<pasta>' : readFileSync(abs, 'utf8'); }
  return o;
}
const eventos = (dir, id) => { const l = diario.lerEstrito(dirDe(dir, id)); assert.ok(l.ok, `diário de ${id}: ${JSON.stringify(l)}`); return l.eventos; };
const encerradas = (dir, id) => eventos(dir, id).filter((e) => e.tipo === 'entrega.encerrada');
const publicada = (dir, id) => entregaPublicada(dir, id, SESSAO_QUALQUER);
const painelEstado = (dir) => { const r = spawnSync(process.execPath, [PAINEL, 'estado'], { cwd: dir, encoding: 'utf8', env: envLimpo() }); assert.equal(r.status, 0, r.stdout.slice(0, 300) + r.stderr.slice(0, 300)); return JSON.parse(r.stdout).estado.projeto; };
const arquivosDe = (id, ...ns) => ns.map((n) => `src/${id}-${n}.ts`);

// ───────────── GM-36 T9: base reescrita (a PR sai da base; datas e conteúdos sob controle) ─────────────

const MIN = 60_000;
const iso = (deslocMs) => new Date(Date.now() + deslocMs).toISOString().replace(/\.\d+Z$/, 'Z');
/** git com data fixa de autor e de commit (o `--since` do log lê a do commit). */
const gEm = (dir, em, ...a) => execFileSync('git', ['-c', 'user.name=F', '-c', 'user.email=f@example.invalid', '-c', 'user.useConfigOnly=true', '-c', 'commit.gpgsign=false', '-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_DATE: em, GIT_COMMITTER_DATE: em } }).trim();
/** Grava `{caminho: texto}` (texto `null` apaga) e comita nessa data; devolve o oid. */
function commitar(dir, arquivos, msg, em = iso(0)) {
  for (const [c, t] of Object.entries(arquivos)) {
    if (t === null) rmSync(join(dir, c), { force: true });
    else { mkdirSync(dirname(join(dir, c)), { recursive: true }); writeFileSync(join(dir, c), t); }
  }
  g(dir, 'add', '-A', '--', ...Object.keys(arquivos));
  gEm(dir, em, 'commit', '-q', '-m', msg);
  return g(dir, 'rev-parse', 'HEAD');
}
const planoJson = (id, arquivos, spec = 'docs/spec.md') => `${JSON.stringify({ entrega: id, spec, tasks: [{ id: 'T1', titulo: 'Task 1', deps: [], arquivos }] }, null, 2)}\n`;
/** Entrega sem diário com 1 task que declara `arquivos` como estão (`x/` fica pasta), e o card do quadro. */
function entregaCom(dir, id, arquivos, status = 'Revisão e teste') {
  const d = dirDe(dir, id);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'plano.json'), planoJson(id, arquivos));
  writeFileSync(join(dir, 'docs', 'cards', `${id}.md`), `---\nid: ${id}\nstatus: ${status}\natualizadoEm: 2026-12-20\n---\n# ${id} titulo\n`);
  return d;
}
const cena = (dir) => { g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena'); };
const noPlano = (id) => `.harness/entregas/${id}/plano.json`;
/**
 * O release reescreve a base: a PR entra em squash na `main` (data `prEm`), e a `main` volta (reset + push forçado) para o commit anterior mais 1 commit de release (`release`, data `releaseEm`).
 * O commit da PR deixa de ser ancestral da base e fica só como objeto do clone. Devolve a PR no formato de `prJson`.
 */
function perderAPr(dir, { pr, release = pr, prEm = iso(-60 * MIN), releaseEm = iso(-30 * MIN) }) {
  const oid = commitar(dir, pr, 'squash da PR', prEm);
  g(dir, 'push', '-q', 'origin', 'main');
  g(dir, 'reset', '-q', '--hard', `${oid}^`);
  const rel = commitar(dir, release, 'release', releaseEm);
  g(dir, 'push', '-q', '-f', 'origin', 'main');
  assert.throws(() => g(dir, 'merge-base', '--is-ancestor', oid, 'main'), 'a PR saiu da base');
  return { oid, caminhos: Object.keys(pr).filter((c) => pr[c] !== null), commits: 1, rel, mergedAt: prEm };
}
const ghDaPr = (numero, pr, extra = {}) => ghFalso({ [numero]: prJson(numero, pr, { mergedAt: pr.mergedAt, ...extra }) });
/** O mesmo, mas num clone que NUNCA teve o commit da PR: ele nasce em outro clone, vai ao remoto por um ramo que some e a `main` do remoto é reescrita. O clone sob teste só busca a `main` nova. */
function perderAPrNumCloneSemOCommit(dir, { pr, release = pr, prEm = iso(-60 * MIN), releaseEm = iso(-30 * MIN) }) {
  g(dir, 'push', '-q', 'origin', 'main');
  const bare = g(dir, 'remote', 'get-url', 'origin');
  g(bare, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  const outro = tmp('enc-outro-');
  execFileSync('git', ['clone', '-q', bare, outro], { stdio: 'ignore' });
  const oid = commitar(outro, pr, 'squash da PR', prEm);
  g(outro, 'push', '-q', 'origin', 'HEAD:refs/heads/pr-temporario');
  g(outro, 'push', '-q', 'origin', ':pr-temporario');
  g(outro, 'reset', '-q', '--hard', `${oid}^`);
  commitar(outro, release, 'release', releaseEm);
  g(outro, 'push', '-q', '-f', 'origin', 'main');
  g(dir, 'fetch', '-q', 'origin');
  assert.throws(() => g(dir, 'cat-file', '-e', `${oid}^{commit}`), 'o clone não tem o commit da PR');
  return { oid, caminhos: Object.keys(pr).filter((c) => pr[c] !== null), commits: 1, mergedAt: prEm };
}
/** Roda `fn` com a pasta sem gravação e devolve a permissão mesmo que `fn` lance. */
function comPastaSoLeitura(pasta, fn, modo = 0o555) {
  chmodSync(pasta, modo);
  try { return fn(); } finally { chmodSync(pasta, 0o755); }
}
/** `git` falso na frente do PATH: o subcomando `sub` sai com `rc` e `erro` no stderr; o resto vai ao git real. */
function gitQueFalha(sub, rc, erro) {
  const dir = tmp('enc-gitrc-');
  writeFileSync(join(dir, 'git'), `#!/bin/sh\nfor a in "$@"; do case "$a" in ${sub}) echo "${erro}" >&2; exit ${rc};; esac; done\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  return dir;
}

// ───────────── o acerto ─────────────

test('acerto-sem-diario-grava: plano de 3 tasks, 0 diário, PR mesclada que mudou 1 arquivo do plano ⇒ entrega.encerrada via dono gravada e relida; o painel dá a linha como feita com 3 estimadas e integradas 0', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena');
  assert.deepEqual(readdirSync(dirDe(dir, 'PBI-1')), ['plano.json'], 'antes: 0 diário');
  const antes = painelEstado(dir);
  assert.equal(antes.linhas.find((l) => l.id === 'PBI-1').feito, false, 'antes: a entrega está aberta (0 % no painel de hoje)');
  const pr = squash(dir, [...arquivosDe('PBI-1', 2), 'src/outro.ts']);
  const gh = ghFalso({ 10: prJson(10, pr) });
  const msg = passou(encerrar(dir, 'PBI-1 10', gh));
  assert.match(msg, /PBI-1.*PR #10/);
  assert.equal(gh.chamadas().length, 1, 'o gh é chamado 1 vez');
  const campos = gh.chamadas()[0].replace(/^pr view 10 --json /, '').split(',');
  for (const c of ['number', 'state', 'mergedAt', 'baseRefName', 'mergeCommit', 'changedFiles', 'files', 'commits']) assert.ok(campos.includes(c), `o gh é pedido com o campo ${c}`);
  const ev = eventos(dir, 'PBI-1');
  assert.deepEqual(ev.map((e) => e.tipo), ['entrega.encerrada'], 'só entrega.encerrada: nenhum task.* (T18e: o acerto não grava task.integrada)');
  assert.deepEqual(ev[0].dados, { entrega: 'PBI-1', pr: 10, via: 'dono', mergeado_em: MERGED_AT });
  assert.equal(ev[0].agente, 'orquestrador'); assert.equal(ev[0].sessao, 'S-dono'); assert.equal(ev[0].autor, 'dono@teste.local'); assert.equal(ev[0].seq, 1);
  assert.deepEqual(readdirSync(dirDe(dir, 'PBI-1')).sort(), ['events.S-dono.jsonl', 'plano.json']);
  assert.equal(publicada(dir, 'PBI-1'), true);
  const depois = painelEstado(dir);
  const linha = depois.linhas.find((l) => l.id === 'PBI-1');
  assert.equal(linha.feito, true, `a linha é feita: ${linha.texto}`);
  assert.equal(depois.totais.estimadas, 3, 'as 3 tasks sem registro saem como estimadas');
  assert.equal(depois.totais.integradas, 0, 'nenhuma medida: o acerto não inventa integrada');
});

test('acerto-exige-a-entrega-na-pr: PR mesclada que não toca o plano.json nem arquivo do plano ⇒ pr_sem_a_entrega, nenhum arquivo criado em .harness; cada forma de tocar vale por si', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena');
  const antes = todos(dir);
  const casos = [
    ['só outro arquivo', ['src/outro.ts']],
    ['sufixo do caminho do plano', ['x/src/PBI-1-2.ts']],
    ['prefixo do caminho do plano', ['src/PBI-1-2.tsx']],
    ['o plano.json de outra entrega', ['src/qualquer.ts'], ['.harness/entregas/PBI-2/plano.json']],
  ];
  for (const [nome, caminhos, noGh = caminhos] of casos) {
    const pr = squash(dir, caminhos);
    const gh = ghFalso({ 10: prJson(10, { ...pr, caminhos: noGh }) });
    const razao = bloqueou(encerrar(dir, 'PBI-1 10', gh), /pr_sem_a_entrega/);
    assert.match(razao, /PBI-1/, nome);
    assert.deepEqual(todos(dir), antes, `${nome}: 0 bytes e nenhuma pasta nova`);
    assert.equal(existsSync(join(dir, '.harness', 'entregas', 'PBI-1', 'events.S-dono.jsonl')), false, nome);
    assert.equal(gh.chamadas().length, 1, nome);
  }
  // as 2 formas que valem, cada uma sozinha: só o plano.json da entrega; só 1 arquivo do plano
  const soPlano = squash(dir, ['src/so-o-plano.ts']);
  passou(encerrar(dir, 'PBI-1 10', ghFalso({ 10: prJson(10, { ...soPlano, caminhos: ['.harness/entregas/PBI-1/plano.json'] }) })));
  assert.equal(encerradas(dir, 'PBI-1').length, 1, 'só o plano.json basta');
  entrega(dir, 'PBI-3', 3);
  const soArquivo = squash(dir, arquivosDe('PBI-3', 3));
  passou(encerrar(dir, 'PBI-3 11', ghFalso({ 11: prJson(11, soArquivo) })));
  assert.equal(encerradas(dir, 'PBI-3').length, 1, 'só 1 arquivo do plano basta');
});

test('acerto-exige-a-entrega-na-pr-100-ou-mais: com 100 arquivos ou mais o gh só lista 100; squash, merge commit e rebase decidem pelo git diff do commit do merge', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  entrega(dir, 'PBI-2', 3);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena');
  const massa = (prefixo, n) => Array.from({ length: n }, (_, i) => `${prefixo}/f${String(i).padStart(3, '0')}.ts`);
  // o arquivo do plano é o PRIMEIRO da PR (no 1º commit do merge commit e do rebase) e o gh lista os 100 ÚLTIMOS: fora da lista do gh, só o git o vê, e no rebase só o intervalo de todos os commits o acha
  const formas = { squash: (c) => squash(dir, c), 'merge commit': (c) => mergeCommit(dir, [c.slice(0, 60), c.slice(60)]), rebase: (c) => rebase(dir, [c.slice(0, 60), c.slice(60)]) };
  let n = 20;
  for (const [nome, fazer] of Object.entries(formas)) {
    const id = `PBI-${n}`; n += 1; entrega(dir, id, 3);
    const numero = 30 + n;
    const comPlano = fazer([...arquivosDe(id, 2), ...massa(`bulk${n}`, 119)]);
    const gh = ghFalso({ [numero]: prJson(numero, comPlano, { listados: comPlano.caminhos.slice(-100) }) });
    const listado = JSON.parse(readFileSync(join(gh.dir, `pr-${numero}.json`), 'utf8'));
    assert.equal(listado.files.length, 100, 'o gh lista só 100'); assert.equal(listado.changedFiles, 120); assert.ok(!listado.files.some((f) => f.path === arquivosDe(id, 2)[0]), 'o arquivo do plano está fora da lista do gh');
    passou(encerrar(dir, `${id} ${numero}`, gh));
    assert.equal(encerradas(dir, id).length, 1, `${nome}: com o arquivo do plano só no git diff, grava`);
    const id2 = `PBI-${n}`; n += 1; entrega(dir, id2, 3);
    const numero2 = 30 + n;
    const semPlano = fazer(massa(`bulk${n}`, 120));
    const gh2 = ghFalso({ [numero2]: prJson(numero2, semPlano) });
    const antes = todos(dir);
    bloqueou(encerrar(dir, `${id2} ${numero2}`, gh2), /pr_sem_a_entrega/);
    assert.deepEqual(todos(dir), antes, `${nome}: 100+ arquivos sem o plano ⇒ nada gravado`);
  }
});

test('acerto-limite-de-100-arquivos: com 99 a lista do gh decide e o git diff não é consultado; com 100 o git diff é consultado; lista do gh mais curta que o total também vai ao git', () => {
  const dir = repo();
  for (const id of ['PBI-1', 'PBI-2', 'PBI-3', 'PBI-4']) entrega(dir, id, 3);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena');
  const massa = (prefixo, n) => Array.from({ length: n }, (_, i) => `${prefixo}/f${String(i).padStart(3, '0')}.ts`);
  const falsos = (n) => Array.from({ length: n }, (_, i) => `so-no-gh/f${i}.ts`);
  // 99: o commit do merge tem o arquivo do plano, mas o gh lista 99 outros caminhos: só a lista do gh vale ⇒ recusa
  const c99 = squash(dir, [...arquivosDe('PBI-1', 1), ...massa('n99', 98)]);
  const antes = todos(dir);
  bloqueou(encerrar(dir, 'PBI-1 10', ghFalso({ 10: prJson(10, c99, { listados: falsos(99), changedFiles: 99 }) })), /pr_sem_a_entrega/);
  assert.deepEqual(todos(dir), antes);
  // 100: o mesmo, com o commit do merge de 100 arquivos: o git diff é consultado ⇒ grava
  const c100 = squash(dir, [...arquivosDe('PBI-2', 1), ...massa('n100', 99)]);
  passou(encerrar(dir, 'PBI-2 11', ghFalso({ 11: prJson(11, c100, { listados: falsos(100), changedFiles: 100 }) })));
  assert.equal(encerradas(dir, 'PBI-2').length, 1, '100 arquivos: o git diff decide');
  // menos de 100 mas o gh lista menos do que o total (changedFiles 50, lista de 10): o git diff completa
  const c50 = squash(dir, [...arquivosDe('PBI-3', 1), ...massa('n50', 49)]);
  passou(encerrar(dir, 'PBI-3 12', ghFalso({ 12: prJson(12, c50, { listados: falsos(10), changedFiles: 50 }) })));
  assert.equal(encerradas(dir, 'PBI-3').length, 1, 'lista do gh incompleta: o git diff completa');
  // o git diff que não bate com o total do gh não vira prova
  const cDiverge = squash(dir, [...arquivosDe('PBI-4', 1), ...massa('nd', 4)]);
  const antes4 = todos(dir);
  bloqueou(encerrar(dir, 'PBI-4 13', ghFalso({ 13: prJson(13, cDiverge, { listados: falsos(10), changedFiles: 120 }) })), /pr_nao_conferido.*120 arquivos/);
  assert.deepEqual(todos(dir), antes4);
  // abaixo de 100 e a lista do gh inteira: o git diff não é consultado (o gh lista o arquivo do plano que o commit do merge não tocou)
  entrega(dir, 'PBI-9', 3);
  const soNoGh = squash(dir, ['src/outro99.ts']);
  passou(encerrar(dir, 'PBI-9 14', ghFalso({ 14: prJson(14, { ...soNoGh, caminhos: [...soNoGh.caminhos, ...arquivosDe('PBI-9', 1)] }) })));
  assert.equal(encerradas(dir, 'PBI-9').length, 1, 'com menos de 100 arquivos vale a lista do gh');
});

test('acerto-exige-o-merge-na-base: PR aberta, fechada sem merge, de outra base, commit do merge ausente ou fora da base ⇒ recusa com o motivo próprio de cada caso, nada gravado', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena');
  const antes = todos(dir);
  const pr = squash(dir, arquivosDe('PBI-1', 1));
  g(dir, 'checkout', '-q', '-b', 'fora'); const fora = gravar(dir, ['fora.txt'], 'so no ramo'); g(dir, 'checkout', '-q', 'main');
  const casos = [
    ['PR aberta', prJson(10, pr, { state: 'OPEN', mergedAt: null }), /pr_nao_mergeado/],
    ['PR fechada sem merge', prJson(10, pr, { state: 'CLOSED', mergedAt: null }), /pr_nao_mergeado/],
    ['PR aberta com data de merge', prJson(10, pr, { state: 'OPEN' }), /pr_nao_mergeado/],
    ['MERGED sem data', prJson(10, pr, { mergedAt: null }), /pr_nao_mergeado/],
    ['base diferente da base da entrega', prJson(10, pr, { base: 'release' }), /pr_base_diferente.*release.*main/],
    ['commit do merge ausente no git local', prJson(10, pr, { oid: OID('e') }), /pr_nao_conferido.*git fetch/],
    ['sem commit do merge no gh', prJson(10, pr, { semMerge: true }), /pr_nao_conferido.*não traz o commit do merge/],
    ['commit do merge fora da base local', prJson(10, pr, { oid: fora }), /pr_fora_da_base/],
    ['commit do merge que não é um sha', prJson(10, pr, { oid: '--output=x' }), /pr_nao_conferido.*não traz o commit do merge/],
  ];
  const razoes = new Set();
  for (const [nome, json, causa] of casos) {
    const gh = ghFalso({ 10: json });
    razoes.add(bloqueou(encerrar(dir, 'PBI-1 10', gh), causa).replace(/\d+/g, '#'));
    assert.deepEqual(todos(dir), antes, `${nome}: nada gravado`);
    assert.equal(gh.chamadas().length, 1, nome);
  }
  assert.equal(razoes.size, casos.length - 1, 'cada caso tem o seu motivo (sem commit do merge e sha inválido são a mesma saída do gh incompleta)');
  // o que vale: o commit só está na base local (origin/main não o tem) e o contrário (origin/main tem, a main local ficou para trás)
  const soLocal = gravar(dir, arquivosDe('PBI-1', 3), 'so local');
  passou(encerrar(dir, 'PBI-1 11', ghFalso({ 11: prJson(11, { oid: soLocal, caminhos: arquivosDe('PBI-1', 3), commits: 1 }) })));
});

test('acerto-exige-o-merge-na-base-origin: o commit só em origin/main (a main local ficou para trás) vale; a base declarada pela config de origin/HEAD é a base da entrega', () => {
  const dir = repo({ fluxo: { mapeamento: { FL1: 'docs/cards' } }, entrega: { base: 'release' } });
  g(dir, 'push', '-q', 'origin', 'main'); // a config está no commit base; origin/HEAD é main
  entrega(dir, 'PBI-1', 3);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena'); g(dir, 'push', '-q', 'origin', 'main');
  g(dir, 'checkout', '-q', '-b', 'release'); const naRelease = gravar(dir, arquivosDe('PBI-1', 1), 'na release'); g(dir, 'push', '-q', 'origin', 'release'); g(dir, 'checkout', '-q', 'main');
  const pr = { oid: naRelease, caminhos: arquivosDe('PBI-1', 1), commits: 1 };
  const antes = todos(dir);
  bloqueou(encerrar(dir, 'PBI-1 10', ghFalso({ 10: prJson(10, pr, { base: 'main' }) })), /pr_base_diferente.*main.*release/);
  assert.deepEqual(todos(dir), antes);
  // a main local ainda não tem o commit da release; só origin/release o tem: apaga o ramo local
  g(dir, 'branch', '-q', '-D', 'release');
  passou(encerrar(dir, 'PBI-1 10', ghFalso({ 10: prJson(10, pr, { base: 'release' }) })));
  assert.equal(encerradas(dir, 'PBI-1').length, 1);
});

test('acerto-de-dentro-de-uma-worktree-e-caminho-com-espaco: o hook rodado numa worktree de repositório com espaço no caminho prova no git da raiz principal e grava no diário da raiz principal', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena');
  const pr = squash(dir, arquivosDe('PBI-1', 2));
  const comEspaco = join(tmp('enc com espaco '), 'wt de trabalho');
  g(dir, 'worktree', 'add', '-q', '-b', 'wt/x', comEspaco);
  const r = hook(comEspaco, 'encerrar', 'PBI-1 10', { gh: ghFalso({ 10: prJson(10, pr) }) });
  passou(r);
  assert.equal(encerradas(dir, 'PBI-1').length, 1, 'gravou no diário da raiz principal');
  assert.equal(existsSync(join(comEspaco, '.harness', 'entregas', 'PBI-1', 'events.S-dono.jsonl')), false, 'nada no diário da worktree');
});

test('acerto-so-o-dono: stdin com agent_id, sessão de vaga sem posse ou chamada pelo loop.mjs ⇒ recusa, como hoje; nenhum argumento de CLI grava o evento', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena');
  const pr = squash(dir, arquivosDe('PBI-1', 1));
  const antes = todos(dir);
  const gh = ghFalso({ 10: prJson(10, pr) });
  bloqueou(encerrar(dir, 'PBI-1 10', gh, { extra: { agent_id: 'ag-1' } }), /subagent/);
  bloqueou(encerrar(dir, 'PBI-1 10', gh, { env: { GABARITO_VAGA_TOKEN: 'abcdef0123456789abcdef0123456789', GABARITO_VAGA: 'v1' } }), /sem posse/);
  assert.deepEqual(todos(dir), antes);
  assert.equal(gh.chamadas().length, 0, 'recusado antes do gh');
  // o CLI do loop e o herdar não têm caminho para o acerto nem para o lote
  const formas = [['encerrar', 'PBI-1', '10'], ['encerrar', 'PBI-1,PBI-2', '10'], ['encerrar', '--entrega', 'PBI-1', '--pr', '10', '--via', 'dono'], ['acertar', 'PBI-1', '10'], ['encerrar-lote', 'PBI-1,PBI-2', '10']];
  for (const f of formas) {
    const r = spawnSync(process.execPath, [LOOP, ...f], { cwd: dir, encoding: 'utf8', env: envLimpo({ PATH: `${gh.dir}:${process.env.PATH}` }) });
    assert.notEqual(r.status, 0, `loop.mjs ${f.join(' ')}`);
  }
  assert.deepEqual(todos(dir), antes, 'nenhum argumento do CLI grava');
  assert.equal(gh.chamadas().length, 0);
});

// ───────────── o lote ─────────────

/** Lote de `n` entregas feitas (100 % no diário) e 1 PR de merge commit que toca 1 arquivo do plano de cada uma. */
function cenaDoLote(n = 5, prefixo = 'LT') {
  const dir = repo();
  const ids = Array.from({ length: n }, (_, i) => `${prefixo}-${i + 1}`);
  for (const id of ids) entregaFeita(dir, id, 2);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena');
  const pr = mergeCommit(dir, ids.map((id) => arquivosDe(id, 1)));
  return { dir, ids, pr, gh: ghFalso({ 10: prJson(10, pr) }) };
}

test('lote-encerra-as-5: 5 entregas com 100 % e 1 PR de lote que as contém ⇒ 5 eventos, 1 por diário, com o mesmo PR; a resposta lista as 5; o gh é chamado 1 vez', () => {
  const { dir, ids, gh } = cenaDoLote(5);
  for (const id of ids) assert.equal(publicada(dir, id), false);
  const msg = passou(encerrar(dir, `${ids.join(',')} 10 2.8.4`, gh));
  for (const id of ids) assert.match(msg, new RegExp(id), `a resposta lista ${id}`);
  assert.match(msg, /PR #10/);
  assert.equal(gh.chamadas().length, 1, 'o gh é consultado 1 vez por PR, não 1 por entrega');
  const sessoes = new Set();
  for (const id of ids) {
    const enc = encerradas(dir, id);
    assert.equal(enc.length, 1, `${id}: 1 evento`);
    assert.deepEqual(enc[0].dados, { entrega: id, pr: 10, via: 'dono', mergeado_em: MERGED_AT, versao: '2.8.4' });
    assert.equal(publicada(dir, id), true);
    sessoes.add(`${id}:${enc[0].sessao}`);
  }
  assert.equal(sessoes.size, 5);
});

test('lote-tudo-ou-nada: 1 das 5 sem prova, inexistente, com diário corrompido ou já encerrada por outro PR ⇒ nenhuma gravada e a resposta diz qual e por quê', () => {
  const { dir, ids, pr } = cenaDoLote(5);
  const antes = todos(dir);
  // (a) a 3ª não está na PR
  entrega(dir, 'LT-9', 2);
  const gh = ghFalso({ 10: prJson(10, pr) });
  let razao = bloqueou(encerrar(dir, `${ids.slice(0, 2).join(',')},LT-9,${ids.slice(2).join(',')} 10`, gh), /pr_sem_a_entrega/);
  assert.match(razao, /LT-9/); for (const id of ids) assert.doesNotMatch(razao, new RegExp(`${id}\\b`), 'as boas não são citadas como falha');
  assert.equal(gh.chamadas().length, 1);
  assert.deepEqual(Object.keys(todos(dir)).filter((k) => k.includes('LT-9')), ['LT-9', 'LT-9/plano.json']);
  const meio = todos(dir); // o LT-9 de (a) existe; as 5 seguem como estavam
  for (const k of Object.keys(antes)) assert.equal(meio[k], antes[k], `${k} intacto`);
  // (b) inexistente: sem gh
  const gh2 = ghFalso({ 10: prJson(10, pr) });
  razao = bloqueou(encerrar(dir, `${ids.join(',')},LT-77 10`, gh2), /entrega_inexistente/);
  assert.match(razao, /LT-77/); assert.equal(gh2.chamadas().length, 0, 'recusa local antes do gh');
  assert.equal(existsSync(dirDe(dir, 'LT-77')), false, 'a pasta inexistente não nasce');
  // (c) diário corrompido: sem gh
  mkdirSync(dirDe(dir, 'LT-8'), { recursive: true });
  writeFileSync(join(dirDe(dir, 'LT-8'), 'plano.json'), JSON.stringify({ entrega: 'LT-8', tasks: [] }));
  writeFileSync(join(dirDe(dir, 'LT-8'), 'events.x.jsonl'), '{isto não é json\n');
  const gh3 = ghFalso({ 10: prJson(10, pr) });
  razao = bloqueou(encerrar(dir, `${ids.join(',')},LT-8 10`, gh3), /diario_invalido/);
  assert.match(razao, /LT-8/); assert.equal(gh3.chamadas().length, 0);
  // (d) encerrada por OUTRO PR: recusa tudo
  semear(dir, ids[4], 'entrega.encerrada', { entrega: ids[4], pr: 7, via: 'dono', mergeado_em: MERGED_AT });
  const gh4 = ghFalso({ 10: prJson(10, pr) });
  const antesD = todos(dir);
  razao = bloqueou(encerrar(dir, `${ids.join(',')} 10`, gh4), /entrega_ja_encerrada/);
  assert.match(razao, new RegExp(`${ids[4]}.*#7`)); assert.equal(gh4.chamadas().length, 0);
  assert.deepEqual(todos(dir), antesD, 'nada gravado');
  for (const id of ids.slice(0, 4)) assert.equal(encerradas(dir, id).length, 0, `${id}: nenhuma gravada`);
  // (e) 2 falham: a resposta diz as 2
  const gh5 = ghFalso({ 10: prJson(10, pr) });
  razao = bloqueou(encerrar(dir, `${ids.slice(0, 3).join(',')},LT-9,LT-77 10`, gh5), /entrega_inexistente/);
  assert.match(razao, /LT-77/);
});

test('lote-tudo-ou-nada-falha-no-meio: pasta que não aceita gravação é achada ANTES da 1ª gravação; falha DURANTE a gravação diz o que gravou e o que não, e repetir o comando termina o lote', async (t) => {
  const { dir, ids, pr, gh } = cenaDoLote(5);
  // (1) antes da 1ª gravação: a 4ª pasta é só leitura
  if (process.getuid?.() !== 0) {
    comPastaSoLeitura(dirDe(dir, ids[3]), () => {
      const antes = todos(dir);
      const razao = bloqueou(encerrar(dir, `${ids.join(',')} 10`, gh), /gravacao_recusada/);
      assert.match(razao, new RegExp(ids[3]));
      assert.deepEqual(todos(dir), antes, 'a conferência vem antes da 1ª gravação: 0 bytes');
    });
  } else t.diagnostic('root: o teste da pasta só leitura não vale');
  // (2) durante: o diário recusa o 3º evento (executor injetado)
  let chamadas = 0;
  const append = (d, s, ev) => (++chamadas === 3 ? { ok: false, erro: 'disco cheio (simulado)' } : diario.append(d, s, ev));
  const ghProva = () => ({ status: 0, stdout: JSON.stringify(prJson(10, pr)) });
  const r = await encerrarEntrega(dir, `${ids.join(',')} 10`, 'S-dono', { ...SEM_PRAZO, ghProva, append });
  assert.equal(r.ok, false);
  assert.equal(r.erro, 'gravacao_parcial');
  assert.match(r.mensagem, new RegExp(`gravadas: ${ids[0]}, ${ids[1]}`));
  assert.match(r.mensagem, new RegExp(`não gravadas: ${ids[2]}, ${ids[3]}, ${ids[4]}`));
  assert.match(r.mensagem, /disco cheio/);
  assert.match(r.mensagem, /repita o mesmo comando/);
  assert.deepEqual(ids.map((id) => encerradas(dir, id).length), [1, 1, 0, 0, 0]);
  // repetir: as 2 gravadas são puladas, as 3 faltantes gravam
  const msg = passou(encerrar(dir, `${ids.join(',')} 10`, gh));
  assert.deepEqual(ids.map((id) => encerradas(dir, id).length), [1, 1, 1, 1, 1]);
  assert.match(msg, new RegExp(`puladas.*${ids[0]}`));
});

test('lote-repete-sem-dano: rodar de novo o mesmo lote ⇒ as já encerradas por esse PR saem como puladas, sem evento novo e sem gh; mistura grava só as novas; encerrada por outro PR ⇒ recusa', () => {
  const { dir, ids, gh } = cenaDoLote(5);
  passou(encerrar(dir, `${ids.join(',')} 10`, gh));
  const gravado = todos(dir);
  const gh2 = ghFalso({ 10: prJson(10, { oid: 'x', caminhos: [], commits: 1 }) });
  const msg = passou(encerrar(dir, `${ids.join(',')} #10`, gh2));
  for (const id of ids) assert.match(msg, new RegExp(id));
  assert.match(msg, /puladas/); assert.doesNotMatch(msg, /encerradas pelo dono:/);
  assert.deepEqual(todos(dir), gravado, 'nenhum evento novo');
  assert.equal(gh2.chamadas().length, 0, 'nada a provar: o gh não é chamado');
  // mistura: 3 já encerradas por este PR e 2 novas
  const nova = cenaDoLote(5, 'MX');
  passou(encerrar(nova.dir, `${nova.ids.slice(0, 3).join(',')} 10`, nova.gh));
  const msg2 = passou(encerrar(nova.dir, `${nova.ids.join(',')} 10`, nova.gh));
  assert.match(msg2, /puladas.*MX-1, MX-2, MX-3/); assert.match(msg2, /encerradas pelo dono.*MX-4, MX-5/);
  assert.deepEqual(nova.ids.map((id) => encerradas(nova.dir, id).length), [1, 1, 1, 1, 1]);
  // por OUTRO PR ⇒ recusa tudo (a PR 11 prova o resto, mas não vale)
  const ghOutro = ghFalso({ 11: prJson(11, nova.pr) });
  const antes = todos(nova.dir);
  bloqueou(encerrar(nova.dir, `${nova.ids.join(',')} 11`, ghOutro), /entrega_ja_encerrada.*#10/);
  assert.deepEqual(todos(nova.dir), antes);
  // por um PR de número MENOR (a entrega foi encerrada pelo 10, o lote vem com o 9): também recusa, não pula
  const ghMenor = ghFalso({ 9: prJson(9, nova.pr) });
  bloqueou(encerrar(nova.dir, `${nova.ids.join(',')} 9`, ghMenor), /entrega_ja_encerrada.*#10/);
  assert.deepEqual(todos(nova.dir), antes);
});

test('lote-forma: id repetido, 21 ids, vírgula solta, espaço na lista ou "parcial" com lista ⇒ id_invalido com o uso novo; 2 e 20 ids passam da forma', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 1);
  const gh = ghFalso({ 10: prJson(10, { oid: OID('a'), caminhos: [] }) });
  const antes = todos(dir);
  const ids = (n) => Array.from({ length: n }, (_, i) => `LT-${i + 1}`);
  const ruins = ['PBI-1,PBI-1 10', `${ids(21).join(',')} 10`, 'PBI-1,,PBI-2 10', ',PBI-1,PBI-2 10', 'PBI-1,PBI-2, 10', 'PBI-1, PBI-2 10', 'PBI-1,PBI-2 10 parcial', 'PBI-1,pbi-2 10', 'PBI-1,PBI-2,PBI-1 10', 'PBI-1,PBI-2 0', 'PBI-1,PBI-2 10 v2.8.4', 'PBI-1,PBI-2 10 2.8.4 extra'];
  for (const ruim of ruins) {
    const razao = bloqueou(encerrar(dir, ruim, gh), /id_invalido/);
    assert.ok(razao.includes(`uso: ${USO_NOVO})`), `${ruim}: o uso novo`);
  }
  assert.deepEqual(todos(dir), antes); assert.equal(gh.chamadas().length, 0);
  // o limite exato: 2 e 20 ids passam da forma e caem em outra recusa (a entrega não existe), nunca em id_invalido
  for (const lista of [ids(2), ids(20)]) { const r = bloqueou(encerrar(dir, `${lista.join(',')} 10`, gh), /entrega_inexistente/); assert.doesNotMatch(r, /id_invalido/); }
  // a forma de hoje segue: 1 id, com `#` e com `parcial`
  bloqueou(encerrar(dir, 'PBI-1 #0', gh), /id_invalido/);
});

// ───────────── o que não muda e o que o acerto não aceita ─────────────

test('caminho-de-hoje-nao-pede-prova: 1 entrega COM diário segue pelo gh de hoje (3 campos), sem base, sem arquivos e sem git', () => {
  const dir = repo();
  entregaFeita(dir, 'PBI-1', 2);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena');
  const gh = ghFalso({ 10: { number: 10, state: 'MERGED', mergedAt: MERGED_AT } }); // sem baseRefName, mergeCommit nem files
  passou(encerrar(dir, 'PBI-1 10', gh, { pathExtra: [gitTravado()], prazoPadrao: true }));
  assert.deepEqual(gh.chamadas(), ['pr view 10 --json number,state,mergedAt']);
  assert.equal(encerradas(dir, 'PBI-1').length, 1);
});

test('acerto-sem-plano-segue-recusado: pasta sem diário e sem plano.json recusa com a mensagem de hoje; plano ilegível sem diário recusa com o próprio erro; parcial não acerta; nada gravado e sem gh', () => {
  const dir = repo();
  mkdirSync(dirDe(dir, 'GM-20'), { recursive: true }); // pasta vazia
  mkdirSync(dirDe(dir, 'GM-21'), { recursive: true }); writeFileSync(join(dirDe(dir, 'GM-21'), 'plano.json'), '{isto não é json');
  mkdirSync(dirDe(dir, 'GM-22'), { recursive: true }); writeFileSync(join(dirDe(dir, 'GM-22'), 'plano.json'), JSON.stringify({ entrega: 'GM-22', tasks: 'não é lista' }));
  entrega(dir, 'GM-23', 2);
  const gh = ghFalso({ 10: prJson(10, { oid: OID('a'), caminhos: [] }) });
  const antes = todos(dir);
  assert.match(bloqueou(encerrar(dir, 'GM-20 10', gh), /diario_invalido/), /pasta sem diário na entrega GM-20 \(nenhum events\.\*\.jsonl\); nada foi gravado/);
  assert.match(bloqueou(encerrar(dir, 'GM-21 10', gh), /plano_invalido/), /GM-21/);
  assert.match(bloqueou(encerrar(dir, 'GM-22 10', gh), /plano_invalido/), /GM-22/);
  assert.match(bloqueou(encerrar(dir, 'GM-23 10 parcial', gh), /diario_invalido/), /pasta sem diário/, 'parcial não acerta: grava pr.parcial só com diário');
  assert.deepEqual(todos(dir), antes); assert.equal(gh.chamadas().length, 0);
});

test('volta-le-o-acerto: o diário criado pelo acerto passa em lerEstrito e tem as mesmas chaves de evento e de dados de um encerrar de hoje (a 2.8.3 lê)', () => {
  const dir = repo();
  entrega(dir, 'AC-1', 2);
  entregaFeita(dir, 'AC-2', 2);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena');
  const pr = squash(dir, [...arquivosDe('AC-1', 1)]);
  passou(encerrar(dir, 'AC-1 10 2.8.4', ghFalso({ 10: prJson(10, pr) })));
  passou(encerrar(dir, 'AC-2 11 2.8.4', ghFalso({ 11: { number: 11, state: 'MERGED', mergedAt: MERGED_AT } }))); // o caminho de hoje
  const lido = diario.lerEstrito(dirDe(dir, 'AC-1'));
  assert.ok(lido.ok, JSON.stringify(lido));
  const acerto = lido.eventos[0];
  const hoje = encerradas(dir, 'AC-2')[0];
  assert.deepEqual(Object.keys(acerto).sort(), Object.keys(hoje).sort());
  assert.deepEqual(Object.keys(acerto.dados).sort(), Object.keys(hoje.dados).sort());
  assert.equal(acerto.tipo, hoje.tipo); assert.equal(acerto.agente, hoje.agente); assert.equal(acerto.dados.via, 'dono');
  assert.equal(acerto.hash_anterior, null);
  assert.equal(lido.eventos.length, 1);
});

test('herdar-aponta-o-comando: a recusa de task do plano.json traz /gabarito-mestre:encerrar; a decisão não muda (rc 1, nada gravado)', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena');
  const pr = squash(dir, arquivosDe('PBI-1', 1));
  const gh = ghFalso({ 10: prJson(10, pr) });
  const lista = join(tmp('enc-lista-'), 'lista.json');
  writeFileSync(lista, JSON.stringify([1, 2, 3].map((n) => ({ task: `T${n}`, titulo: `Task ${n}`, origem: 'pr:10' }))));
  const antes = todos(dir);
  const r = spawnSync(process.execPath, [ONBOARDING, 'herdar', '--tasks', '--entrega', 'PBI-1', '--arquivo', lista, '--root', dir, '--gravar'], { encoding: 'utf8', input: '', env: envLimpo({ PATH: `${gh.dir}:${process.env.PATH}` }) });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, false);
  for (const t of j.tasks) { assert.equal(t.estado, 'recusada'); assert.match(t.motivo, /\/gabarito-mestre:encerrar <entrega> <PR>/); assert.match(t.motivo, /plano\.json/); }
  assert.deepEqual(todos(dir), antes, 'nada gravado');
});

test('prova-falha-do-gh-nunca-vira-prova: gh ausente, rc 1, não JSON, número trocado, forma errada, data inválida, files ou changedFiles ou commits fora da forma ⇒ pr_nao_conferido com motivo próprio, nada gravado', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena');
  const pr = squash(dir, arquivosDe('PBI-1', 1));
  const bom = prJson(10, pr);
  const antes = todos(dir);
  const casos = [
    ['número trocado', { ...bom, number: 99 }, /fora da forma/],
    ['state que não é texto', { ...bom, state: 1 }, /fora da forma/],
    ['mergedAt que não é data', { ...bom, mergedAt: 'ontem' }, /não é uma data/],
    ['files que não é lista', { ...bom, files: null }, /não traz o commit do merge e a lista/],
    ['file sem path', { ...bom, files: [{ nome: 'a' }] }, /não traz o commit do merge e a lista/],
    ['changedFiles negativo', { ...bom, changedFiles: -1 }, /não traz o commit do merge e a lista/],
    ['changedFiles que não é inteiro', { ...bom, changedFiles: 1.5 }, /não traz o commit do merge e a lista/],
    ['commits que não é lista', { ...bom, commits: 'x' }, /não traz o commit do merge e a lista/],
    ['JSON que é lista', [bom], /fora da forma/],
  ];
  for (const [nome, json, causa] of casos) {
    const gh = ghFalso({ 10: json });
    bloqueou(encerrar(dir, 'PBI-1 10', gh), new RegExp(`pr_nao_conferido.*${causa.source}`));
    assert.deepEqual(todos(dir), antes, nome);
  }
  const rc1 = ghFalso({}); // sem JSON do 10: o falso sai com rc 1
  bloqueou(encerrar(dir, 'PBI-1 10', rc1), /pr_nao_conferido.*o gh saiu com rc 1: sem mensagem/);
  const comErro = ghFalso({}); writeFileSync(join(comErro.dir, 'gh'), '#!/bin/sh\necho "boom do gh" >&2\nexit 2\n');
  bloqueou(encerrar(dir, 'PBI-1 10', comErro), /pr_nao_conferido.*o gh saiu com rc 2: boom do gh/);
  const naoJson = ghFalso({}); writeFileSync(join(naoJson.dir, 'pr-10.json'), 'isto não é json'); writeFileSync(join(naoJson.dir, 'gh'), `#!/bin/sh\ncat "${naoJson.dir}/pr-10.json"\n`);
  bloqueou(encerrar(dir, 'PBI-1 10', naoJson), /pr_nao_conferido.*não é JSON/);
  const semGh = tmp('enc-sem-gh-'); spawnSync('ln', ['-s', GIT_REAL, join(semGh, 'git')]);
  const r = hook(dir, 'encerrar', 'PBI-1 10', { env: { PATH: semGh } });
  bloqueou(r, /pr_nao_conferido.*gh não encontrado/);
  assert.deepEqual(todos(dir), antes);
  // controle: a mesma cena com o JSON bom grava
  passou(encerrar(dir, 'PBI-1 10', ghFalso({ 10: bom })));
});

test('prova-base-inexistente-no-git-local: base declarada que não existe nem em origin nem local ⇒ pr_nao_conferido pedindo git fetch, nada gravado', () => {
  const dir = repo({ fluxo: { mapeamento: { FL1: 'docs/cards' } }, entrega: { base: 'sem-essa' } });
  g(dir, 'push', '-q', 'origin', 'main');
  entrega(dir, 'PBI-1', 3);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'cena');
  const pr = squash(dir, arquivosDe('PBI-1', 1));
  const antes = todos(dir);
  bloqueou(encerrar(dir, 'PBI-1 10', ghFalso({ 10: prJson(10, pr, { base: 'sem-essa' }) })), /pr_nao_conferido.*"sem-essa" não existe no git local.*git fetch/);
  assert.deepEqual(todos(dir), antes);
});

test('lote-conferencia-por-entrega: pasta vazia sem plano, plano ilegível com diário, plano ausente com diário (só o plano.json da PR vale) e diário com evento à frente do relógio ⇒ cada um recusa o lote com o seu erro e nada é gravado', () => {
  const { dir, ids, pr } = cenaDoLote(3, 'CF');
  const antes = todos(dir);
  const gh = ghFalso({ 10: prJson(10, pr) });
  const com = (extra) => `${ids.join(',')},${extra} 10`;
  // (g) pasta vazia, sem diário e sem plano
  mkdirSync(dirDe(dir, 'CF-7'), { recursive: true });
  let razao = bloqueou(encerrar(dir, com('CF-7'), gh), /diario_invalido/);
  assert.match(razao, /CF-7.*pasta sem diário.*sem plano\.json/);
  // (f) plano ilegível, mesmo com diário
  entregaFeita(dir, 'CF-8', 1);
  writeFileSync(join(dirDe(dir, 'CF-8'), 'plano.json'), '{ não é json');
  razao = bloqueou(encerrar(dir, com('CF-8'), gh), /plano_invalido/);
  assert.match(razao, /CF-8.*ilegível/);
  // (h) o diário tem um evento à frente do relógio: o encerramento não valeria
  entregaFeita(dir, 'CF-9', 1);
  diario.append(dirDe(dir, 'CF-9'), 'outra', { ts: '2999-01-01T00:00:00.000Z', autor: 'f@example.invalid', sessao: 'outra', agente: 'orquestrador', tipo: 'entrega.reaberta', dados: { entrega: 'CF-9', em: '2999-01-01T00:00:00.000Z' } });
  razao = bloqueou(encerrar(dir, com('CF-9'), ghFalso({ 10: prJson(10, { ...pr, caminhos: [...pr.caminhos, ...arquivosDe('CF-9', 1)] }) })), /encerramento_sem_efeito/);
  assert.match(razao, /CF-9/);
  for (const id of ids) assert.equal(encerradas(dir, id).length, 0, `${id}: nenhuma gravada`);
  for (const k of Object.keys(antes)) assert.equal(todos(dir)[k], antes[k], `${k} intacto`);
  // plano ausente COM diário: só o plano.json da PR prova; a PR sem ele recusa
  entregaFeita(dir, 'CF-6', 1);
  rmSync(join(dirDe(dir, 'CF-6'), 'plano.json'));
  bloqueou(encerrar(dir, `CF-6,${ids[0]} 10`, gh), /pr_sem_a_entrega.*CF-6/);
  const comPlanoJson = { ...pr, caminhos: [...pr.caminhos, '.harness/entregas/CF-6/plano.json'] };
  const msg = passou(encerrar(dir, `CF-6,${ids[0]} 10`, ghFalso({ 10: prJson(10, comPlanoJson) })));
  assert.match(msg, /encerradas pelo dono: CF-6, CF-1/);
  assert.equal(encerradas(dir, 'CF-6').length, 1);
});

test('lote-gravacao-sem-efeito-diz-onde-parou: o diário que aceita o evento mas não o grava (releitura sem a encerrada) ⇒ gravacao_parcial com a entrega, as gravadas antes e as não gravadas', async () => {
  const { dir, ids, pr } = cenaDoLote(3, 'RL');
  const ghProva = () => ({ status: 0, stdout: JSON.stringify(prJson(10, pr)) });
  let n = 0;
  const append = (d, s, ev) => (++n === 2 ? { ok: true, gravado: 'evento' } : diario.append(d, s, ev)); // o 2º "grava" sem gravar
  const r = await encerrarEntrega(dir, `${ids.join(',')} 10`, 'S-dono', { ...SEM_PRAZO, ghProva, append });
  assert.equal(r.ok, false); assert.equal(r.erro, 'gravacao_parcial');
  assert.match(r.mensagem, new RegExp(`falhou em ${ids[1]}: o evento foi gravado mas o diário relido não dá a entrega por encerrada`));
  assert.match(r.mensagem, new RegExp(`gravadas: ${ids[0]}; não gravadas: ${ids[1]}, ${ids[2]}`));
  assert.deepEqual(ids.map((id) => encerradas(dir, id).length), [1, 0, 0]);
});

// ───────────── GM-36 T9 (D-G28): a base reescrita depois do release ─────────────

test('encerrar-base-reescrita: PR em squash na base e a base volta para a main depois do release ⇒ acerto e lote gravam e a resposta diz que a prova foi pelo conteúdo; também com git fetch origin <sha> feito antes, num clone que não tinha o commit', () => {
  // o acerto
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  cena(dir);
  const pr = perderAPr(dir, { pr: { 'src/PBI-1-2.ts': 'a\n', 'src/outro.ts': 'b\n' } });
  const gh = ghDaPr(10, pr);
  const msg = passou(encerrar(dir, 'PBI-1 10', gh));
  assert.match(msg, /pelo conteúdo/, 'a resposta diz como provou');
  assert.ok(msg.includes('src/PBI-1-2.ts'), `a resposta diz o arquivo: ${msg}`);
  assert.equal(gh.chamadas().length, 1);
  assert.deepEqual(encerradas(dir, 'PBI-1').map((e) => e.dados), [{ entrega: 'PBI-1', pr: 10, via: 'dono', mergeado_em: pr.mergedAt }], 'o mesmo evento de hoje, sem campo novo');
  assert.equal(publicada(dir, 'PBI-1'), true);
  // o lote
  const lote = repo();
  for (const id of ['LB-1', 'LB-2']) entrega(lote, id, 2);
  cena(lote);
  const prL = perderAPr(lote, { pr: { 'src/LB-1-1.ts': 'a\n', 'src/LB-2-2.ts': 'b\n', 'src/outro.ts': 'c\n' } });
  const msgL = passou(encerrar(lote, 'LB-1,LB-2 10 2.8.4', ghDaPr(10, prL)));
  assert.match(msgL, /pelo conteúdo/);
  assert.ok(msgL.includes('LB-1: src/LB-1-1.ts') && msgL.includes('LB-2: src/LB-2-2.ts'), msgL);
  assert.deepEqual(['LB-1', 'LB-2'].map((id) => encerradas(lote, id).length), [1, 1]);
  // num clone sem o commit: recusa com o comando que o traz; com o fetch feito, grava
  const semCommit = repo();
  entrega(semCommit, 'PBI-1', 3);
  cena(semCommit);
  const prS = perderAPrNumCloneSemOCommit(semCommit, { pr: { 'src/PBI-1-2.ts': 'a\n' } });
  const ghS = ghDaPr(10, prS);
  const antes = todos(semCommit);
  bloqueou(encerrar(semCommit, 'PBI-1 10', ghS), /pr_nao_conferido.*git fetch origin/);
  assert.deepEqual(todos(semCommit), antes);
  g(semCommit, 'fetch', '-q', 'origin', prS.oid);
  const msgS = passou(encerrar(semCommit, 'PBI-1 10', ghS));
  assert.match(msgS, /pelo conteúdo/);
  assert.equal(encerradas(semCommit, 'PBI-1').length, 1);
});

test('encerrar-base-que-perdeu-a-pr: a base volta para um commit que não traz a PR ⇒ pr_fora_da_base, nada gravado; também com o mesmo caminho e outro conteúdo, ou o mesmo conteúdo só antes do merge', () => {
  const casos = [
    ['release sem nenhum arquivo da PR', (dir) => perderAPr(dir, { pr: { 'src/PBI-1-2.ts': 'a\n' }, release: { 'release.txt': 'r\n' } })],
    ['o mesmo caminho com outro conteúdo (T9a)', (dir) => perderAPr(dir, { pr: { 'src/PBI-1-2.ts': 'a\n' }, release: { 'src/PBI-1-2.ts': 'outro conteúdo\n' } })],
    ['o mesmo conteúdo só antes do merge (T9b)', (dir) => {
      commitar(dir, { 'src/PBI-1-2.ts': 'v1\n' }, 'antes', iso(-180 * MIN));
      commitar(dir, { 'src/PBI-1-2.ts': 'v2\n' }, 'antes 2', iso(-179 * MIN));
      return perderAPr(dir, { pr: { 'src/PBI-1-2.ts': 'v1\n' }, release: { 'release.txt': 'r\n' } }); // a base volta ao commit "antes 2" + release; a PR devolveu o v1
    }],
  ];
  for (const [nome, montar] of casos) {
    const dir = repo();
    entrega(dir, 'PBI-1', 3);
    cena(dir);
    const antes = todos(dir);
    const pr = montar(dir);
    const gh = ghDaPr(10, pr);
    bloqueou(encerrar(dir, 'PBI-1 10', gh), /pr_fora_da_base/);
    assert.deepEqual(todos(dir), antes, `${nome}: nada gravado`);
    assert.equal(encerradas(dir, 'PBI-1').length, 0, nome);
  }
  // controle da mesma cena do último caso: com o v1 de volta na base DEPOIS do merge, grava
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  cena(dir);
  commitar(dir, { 'src/PBI-1-2.ts': 'v1\n' }, 'antes', iso(-180 * MIN));
  commitar(dir, { 'src/PBI-1-2.ts': 'v2\n' }, 'antes 2', iso(-179 * MIN));
  const pr = perderAPr(dir, { pr: { 'src/PBI-1-2.ts': 'v1\n' }, release: { 'src/PBI-1-2.ts': 'v1\n' } });
  passou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr)));
  assert.equal(encerradas(dir, 'PBI-1').length, 1);
});

test('encerrar-janela-do-merge: o conteúdo entrou na base 4 min antes do merge ⇒ vale; 6 min antes ⇒ recusa (o limite é de 5 min)', () => {
  for (const [antesDoMerge, grava] of [[-10, true], [180, false], [6, false], [5.1, false], [4, true], [4.9, true]]) {
    const dir = repo();
    entrega(dir, 'PBI-1', 3);
    cena(dir);
    const pr = perderAPr(dir, { pr: { 'src/PBI-1-2.ts': 'a\n' }, prEm: iso(-60 * MIN), releaseEm: iso((-60 - antesDoMerge) * MIN) });
    const gh = ghDaPr(10, pr);
    if (grava) { passou(encerrar(dir, 'PBI-1 10', gh)); assert.equal(encerradas(dir, 'PBI-1').length, 1, `${antesDoMerge} min antes`); } else {
      bloqueou(encerrar(dir, 'PBI-1 10', gh), /pr_fora_da_base/);
      assert.equal(encerradas(dir, 'PBI-1').length, 0, `${antesDoMerge} min antes`);
    }
  }
});

test('encerrar-hotfix-nao-prova: f.ts já na main, a PR leva o mesmo f.ts mais feature.ts, a base perde a PR e depois recebe um merge comum de branch velha ⇒ recusa; o mesmo f.ts entrando na main DEPOIS do merge da PR ⇒ grava', () => {
  for (const [hotfixEm, grava] of [[-180, false], [-30, true]]) {
    const dir = repo();
    entrega(dir, 'PBI-1', 3);
    cena(dir);
    const f = 'src/PBI-1-1.ts';
    g(dir, 'checkout', '-q', '-b', 'velha');
    commitar(dir, { 'velha.ts': 'v\n' }, 'branch velha', iso(-120 * MIN));
    g(dir, 'checkout', '-q', '-b', 'pr-perdida', 'main');
    const oid = commitar(dir, { [f]: 'hotfix\n', 'src/feature.ts': 'feature\n' }, 'a PR', iso(-60 * MIN));
    g(dir, 'checkout', '-q', 'main');
    commitar(dir, { [f]: 'hotfix\n' }, 'hotfix direto na main', iso(hotfixEm * MIN));
    gEm(dir, iso(-20 * MIN), 'merge', '-q', '--no-ff', '-m', 'merge comum da branch velha', 'velha');
    g(dir, 'push', '-q', 'origin', 'main');
    const pr = { oid, caminhos: [f, 'src/feature.ts'], commits: 1, mergedAt: iso(-60 * MIN) };
    const antes = todos(dir);
    if (grava) {
      passou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr)));
      assert.equal(encerradas(dir, 'PBI-1').length, 1);
    } else {
      bloqueou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr)), /pr_fora_da_base/);
      assert.deepEqual(todos(dir), antes);
      assert.equal(encerradas(dir, 'PBI-1').length, 0);
    }
  }
});

test('encerrar-so-a-linha-principal: conteúdo que passou por um commit do ramo mesclado e saiu antes do merge não prova (só o 1º pai da base conta)', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  cena(dir);
  g(dir, 'checkout', '-q', '-b', 'lateral');
  commitar(dir, { 'src/PBI-1-2.ts': 'a\n' }, 'entra no ramo', iso(-30 * MIN));
  commitar(dir, { 'src/PBI-1-2.ts': null }, 'sai do ramo', iso(-29 * MIN));
  g(dir, 'checkout', '-q', 'main');
  gEm(dir, iso(-20 * MIN), 'merge', '-q', '--no-ff', '-m', 'merge do ramo lateral', 'lateral');
  g(dir, 'push', '-q', 'origin', 'main');
  g(dir, 'checkout', '-q', '-b', 'pr-perdida', 'HEAD~1');
  const oid = commitar(dir, { 'src/PBI-1-2.ts': 'a\n' }, 'a PR', iso(-60 * MIN));
  g(dir, 'checkout', '-q', 'main');
  bloqueou(encerrar(dir, 'PBI-1 10', ghDaPr(10, { oid, caminhos: ['src/PBI-1-2.ts'], commits: 1, mergedAt: iso(-60 * MIN) })), /pr_fora_da_base/);
  assert.equal(encerradas(dir, 'PBI-1').length, 0);
});

test('encerrar-rename-na-base: o arquivo da PR entrou na base como renomeação do mesmo conteúdo ⇒ vale (o log lê o caminho novo)', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  commitar(dir, { 'src/antigo.ts': 'conteúdo que a renomeação preserva, com linhas suficientes\npara o git achar a semelhança\nsem dúvida\n' }, 'antigo');
  cena(dir);
  const conteudo = readFileSync(join(dir, 'src', 'antigo.ts'), 'utf8');
  const oid = commitar(dir, { 'src/PBI-1-2.ts': conteudo }, 'a PR', iso(-60 * MIN));
  g(dir, 'push', '-q', 'origin', 'main');
  g(dir, 'reset', '-q', '--hard', `${oid}^`);
  g(dir, 'mv', 'src/antigo.ts', 'src/PBI-1-2.ts');
  gEm(dir, iso(-30 * MIN), 'commit', '-q', '-m', 'release renomeia');
  g(dir, 'push', '-q', '-f', 'origin', 'main');
  assert.match(g(dir, 'log', '-1', '--raw', '--format='), /\sR\d+\s/, 'o git vê a renomeação');
  passou(encerrar(dir, 'PBI-1 10', ghDaPr(10, { oid, caminhos: ['src/PBI-1-2.ts'], commits: 1, mergedAt: iso(-60 * MIN) })));
  assert.equal(encerradas(dir, 'PBI-1').length, 1);
});

test('encerrar-caminho-com-espaco-e-aspas: o arquivo que prova tem espaço, aspas e acento no nome ⇒ o -z do diff e do log o devolve inteiro, e a resposta o diz', () => {
  const nome = 'src/com espaço "e" aspas.ts';
  const dir = repo();
  entregaCom(dir, 'PBI-1', [nome]);
  cena(dir);
  const pr = perderAPr(dir, { pr: { [nome]: 'a\n', 'src/zz.ts': 'b\n' } });
  const msg = passou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr)));
  assert.ok(msg.includes(nome), msg);
  assert.equal(encerradas(dir, 'PBI-1').length, 1);
});

test('encerrar-conteudo-por-entrega: lote de GM-1 (a.ts, comum.ts) e GM-2 (b.ts, comum.ts); só a.ts e comum.ts entraram na base ⇒ pr_sem_a_entrega com GM-2, nada gravado; com o plano.json da GM-2 na base, grava', () => {
  const montar = (release, pr) => {
    const dir = repo();
    entregaCom(dir, 'GM-1', ['src/a.ts', 'src/comum.ts']);
    entregaCom(dir, 'GM-2', ['src/b.ts', 'src/comum.ts']);
    cena(dir);
    return { dir, pr: perderAPr(dir, { pr, release }) };
  };
  const daPr = { 'src/a.ts': 'a\n', 'src/b.ts': 'b\n', 'src/comum.ts': 'c\n' };
  const { dir, pr } = montar({ 'src/a.ts': 'a\n', 'src/comum.ts': 'c\n', 'release.txt': 'r\n' }, daPr);
  const antes = todos(dir);
  const razao = bloqueou(encerrar(dir, 'GM-1,GM-2 10', ghDaPr(10, pr)), /pr_sem_a_entrega/);
  assert.match(razao, /GM-2/); assert.doesNotMatch(razao, /GM-1/, 'a entrega provada não é citada'); assert.match(razao, /só arquivo comum a outro plano: src\/comum\.ts\)/, 'a recusa diz só o arquivo comum que chegou à base (não o b.ts, que a PR levou e a base não tem)');
  assert.deepEqual(todos(dir), antes, 'tudo ou nada');
  // com o plano.json da GM-2 na PR e na base (mesmo conteúdo)
  const novo = planoJson('GM-2', ['src/b.ts', 'src/comum.ts'], 'docs/outra-spec.md');
  const c2 = montar({ 'src/a.ts': 'a\n', 'src/comum.ts': 'c\n', [noPlano('GM-2')]: novo }, { ...daPr, [noPlano('GM-2')]: novo });
  const msg = passou(encerrar(c2.dir, 'GM-1,GM-2 10', ghDaPr(10, c2.pr)));
  assert.ok(msg.includes(`GM-2: ${noPlano('GM-2')}`) && msg.includes('GM-1: src/a.ts'), msg);
  assert.deepEqual(['GM-1', 'GM-2'].map((id) => encerradas(c2.dir, id).length), [1, 1]);
});

test('encerrar-arquivo-so-dela: terceiro plano, fora do lote, que cita a.ts ⇒ GM-1 também cai; outro plano ilegível ⇒ só o plano.json prova', () => {
  const daPr = { 'src/a.ts': 'a\n', 'src/b.ts': 'b\n' };
  const cenaCom = (extra) => {
    const dir = repo();
    entregaCom(dir, 'GM-1', ['src/a.ts']);
    entregaCom(dir, 'GM-2', ['src/b.ts']);
    extra(dir);
    cena(dir);
    return dir;
  };
  // controle: sem terceiro plano, o lote grava
  const c0 = cenaCom(() => {});
  passou(encerrar(c0, 'GM-1,GM-2 10', ghDaPr(10, perderAPr(c0, { pr: daPr }))));
  assert.deepEqual(['GM-1', 'GM-2'].map((id) => encerradas(c0, id).length), [1, 1]);
  // terceiro plano fora do lote que cita a.ts: o lote e o acerto de 1 entrega caem em GM-1
  const c1 = cenaCom((d) => entregaCom(d, 'GM-3', ['src/a.ts', 'src/z.ts']));
  const pr1 = perderAPr(c1, { pr: daPr });
  const antes = todos(c1);
  const razao = bloqueou(encerrar(c1, 'GM-1,GM-2 10', ghDaPr(10, pr1)), /pr_sem_a_entrega/);
  assert.match(razao, /GM-1/); assert.doesNotMatch(razao, /GM-2/); assert.match(razao, /src\/a\.ts/);
  bloqueou(encerrar(c1, 'GM-1 10', ghDaPr(10, pr1)), /pr_sem_a_entrega.*GM-1/);
  assert.deepEqual(todos(c1), antes);
  // outro plano ilegível: só o plano.json prova
  const c2 = cenaCom((d) => { mkdirSync(dirDe(d, 'GM-9'), { recursive: true }); writeFileSync(join(dirDe(d, 'GM-9'), 'plano.json'), '{ não é json'); });
  const pr2 = perderAPr(c2, { pr: daPr });
  const antes2 = todos(c2);
  const razao2 = bloqueou(encerrar(c2, 'GM-1,GM-2 10', ghDaPr(10, pr2)), /pr_sem_a_entrega/);
  assert.match(razao2, /GM-1/); assert.match(razao2, /GM-2/); assert.match(razao2, /GM-9.*ilegível/);
  assert.deepEqual(todos(c2), antes2);
  const c3 = cenaCom((d) => { mkdirSync(dirDe(d, 'GM-9'), { recursive: true }); writeFileSync(join(dirDe(d, 'GM-9'), 'plano.json'), '{ não é json'); });
  const p1 = planoJson('GM-1', ['src/a.ts'], 'docs/outra.md'); const p2 = planoJson('GM-2', ['src/b.ts'], 'docs/outra.md');
  const pr3 = perderAPr(c3, { pr: { ...daPr, [noPlano('GM-1')]: p1, [noPlano('GM-2')]: p2 } });
  passou(encerrar(c3, 'GM-1,GM-2 10', ghDaPr(10, pr3)));
  assert.deepEqual(['GM-1', 'GM-2'].map((id) => encerradas(c3, id).length), [1, 1], 'com o plano.json de cada uma, o plano ilegível de outra não pesa');
});

test('encerrar-prova-fraca-nao-vale: só arquivo apagado ou vazio em comum ⇒ recusa; o mesmo caso com conteúdo de verdade grava', () => {
  const casos = [
    ['só apagado', { 'src/PBI-1-1.ts': null }, { 'src/PBI-1-1.ts': null, 'release.txt': 'r\n' }],
    ['só vazio', { 'src/PBI-1-2.ts': '' }, { 'src/PBI-1-2.ts': '', 'release.txt': 'r\n' }],
  ];
  for (const [nome, daPr, release] of casos) {
    const dir = repo();
    entrega(dir, 'PBI-1', 3);
    commitar(dir, { 'src/PBI-1-1.ts': 'existia\n' }, 'o arquivo que a PR apaga');
    cena(dir);
    const antes = todos(dir);
    const pr = perderAPr(dir, { pr: daPr, release });
    bloqueou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr)), /pr_fora_da_base/);
    assert.deepEqual(todos(dir), antes, nome);
  }
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  cena(dir);
  const pr = perderAPr(dir, { pr: { 'src/PBI-1-2.ts': 'cheio\n' } });
  passou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr)));
  assert.equal(encerradas(dir, 'PBI-1').length, 1);
});

test('encerrar-commit-ausente: o commit não está no clone ⇒ pr_nao_conferido com `git fetch origin <sha inteiro>`; a entrega com diário vê também o comando de 1 entrega, a sem diário não; o hook não roda o fetch', () => {
  const dir = repo();
  entregaFeita(dir, 'LD-1', 2);
  entrega(dir, 'LD-2', 2);
  cena(dir);
  const pr = perderAPrNumCloneSemOCommit(dir, { pr: { 'src/LD-1-1.ts': 'a\n', 'src/LD-2-1.ts': 'b\n' } });
  const antes = todos(dir);
  const gh = ghDaPr(10, pr);
  const razao = bloqueou(encerrar(dir, 'LD-1,LD-2 10 2.8.5', gh), /pr_nao_conferido/);
  assert.ok(razao.includes(`git fetch origin ${pr.oid}`), `o sha inteiro: ${razao}`);
  assert.equal(pr.oid.length, 40);
  assert.ok(razao.includes('/gabarito-mestre:encerrar LD-1 10 2.8.5'), 'a com diário vê o comando de 1 entrega');
  assert.ok(!razao.includes('/gabarito-mestre:encerrar LD-2 10'), 'a sem diário não vê');
  assert.deepEqual(todos(dir), antes);
  assert.throws(() => g(dir, 'cat-file', '-e', `${pr.oid}^{commit}`), 'o hook não buscou o commit');
  // o acerto de 1 entrega sem diário: o fetch, e nenhum comando de 1 entrega
  const r2 = bloqueou(encerrar(dir, 'LD-2 10', gh), /pr_nao_conferido/);
  assert.ok(r2.includes(`git fetch origin ${pr.oid}`));
  assert.ok(!r2.includes('/gabarito-mestre:encerrar LD-2 10'));
  // mesmo sem o commit, a com diário segue pelo caminho de hoje (sem prova): o comando dito vale
  const ghHoje = ghFalso({ 10: { number: 10, state: 'MERGED', mergedAt: pr.mergedAt } });
  passou(encerrar(dir, 'LD-1 10 2.8.5', ghHoje, { pathExtra: [gitTravado()], prazoPadrao: true }));
  assert.equal(encerradas(dir, 'LD-1').length, 1);
});

test('encerrar-diz-a-prova: a resposta de acerto e de lote traz 1 arquivo por entrega; arquivo comum e plano.json de outra entrega são ditos', () => {
  // acerto
  const um = repo();
  entrega(um, 'PBI-1', 3);
  cena(um);
  const pr1 = squash(um, [...arquivosDe('PBI-1', 2), 'src/outro.ts']);
  const msg1 = passou(encerrar(um, 'PBI-1 10', ghFalso({ 10: prJson(10, pr1) })));
  assert.ok(msg1.includes('src/PBI-1-2.ts'), msg1);
  assert.doesNotMatch(msg1, /pelo conteúdo/, 'com o commit na base a prova é a de hoje');
  // lote
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/a.ts', 'src/comum.ts']);
  entregaCom(dir, 'GM-2', ['src/b.ts', 'src/comum.ts']);
  entregaCom(dir, 'GM-3', ['src/c.ts']);
  entregaCom(dir, 'GM-4', ['src/z.ts']);
  cena(dir);
  const pr = squash(dir, ['src/zz.ts']);
  const listados = ['src/comum.ts', 'src/a.ts', noPlano('GM-3'), noPlano('GM-4')];
  const msg = passou(encerrar(dir, 'GM-1,GM-2,GM-4 10', ghFalso({ 10: prJson(10, { ...pr, caminhos: listados }) })));
  assert.match(msg, /GM-1: src\/a\.ts \(aviso: a PR traz o plano\.json de GM-3, GM-4 e não o de GM-1\)/, 'o 1º que não é de outra entrega do lote, e o aviso');
  assert.match(msg, /GM-2: src\/comum\.ts \(arquivo comum a outra entrega do lote\) \(aviso: a PR traz o plano\.json de GM-3, GM-4 e não o de GM-2\)/, 'só arquivo comum: marcado');
  assert.ok(msg.includes(`GM-4: ${noPlano('GM-4')}`) && !/GM-4: [^;]*aviso/.test(msg), 'o plano.json da entrega, sem aviso: o dela está na PR');
  assert.deepEqual(['GM-1', 'GM-2', 'GM-4'].map((id) => encerradas(dir, id).length), [1, 1, 1]);
  assert.deepEqual(Object.keys(encerradas(dir, 'GM-2')[0].dados).sort(), ['entrega', 'mergeado_em', 'pr', 'via'], 'só texto: o evento não ganha campo');
});

test('encerrar-100-com-rename: PR de 120 arquivos com 1 rename ⇒ aceita (o git diff conta a renomeação como 1); sem a detecção de renomeação cai', () => {
  const dir = repo();
  entregaCom(dir, 'PBI-1', ['src/novo.ts']);
  commitar(dir, { 'src/velho.ts': 'um arquivo com linhas suficientes\npara a renomeação ser detectada\nsem dúvida nenhuma\n' }, 'velho');
  cena(dir);
  g(dir, 'mv', 'src/velho.ts', 'src/novo.ts');
  const massa = Array.from({ length: 119 }, (_, i) => `bulk/f${String(i).padStart(3, '0')}.ts`);
  for (const c of massa) { mkdirSync(dirname(join(dir, c)), { recursive: true }); writeFileSync(join(dir, c), `${c}\n`); }
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'PR com 1 rename');
  g(dir, 'push', '-q', 'origin', 'main');
  const caminhos = ['src/novo.ts', ...massa];
  const pr = { oid: g(dir, 'rev-parse', 'HEAD'), caminhos, commits: 1 };
  passou(encerrar(dir, 'PBI-1 10', ghFalso({ 10: prJson(10, pr, { listados: caminhos.slice(-100), changedFiles: 120 }) })));
  assert.equal(encerradas(dir, 'PBI-1').length, 1);
});

test('encerrar-pasta-no-plano: `arquivos` com `x/` casa com x/a.ts e não com xy/a.ts, com o commit na base e pelo conteúdo, também no plano de outra entrega', () => {
  // pelo conteúdo, a pasta de OUTRO plano também cobre o que está dentro
  const daPr = { 'x/a.ts': 'a\n', 'src/b.ts': 'b\n' };
  const cenaCom = (pastaDoTerceiro) => { const d = repo(); entregaCom(d, 'GM-1', ['x/a.ts']); entregaCom(d, 'GM-2', ['src/b.ts']); entregaCom(d, 'GM-3', [pastaDoTerceiro]); cena(d); return d; };
  const c1 = cenaCom('x/');
  const antes = todos(c1);
  bloqueou(encerrar(c1, 'GM-1,GM-2 10', ghDaPr(10, perderAPr(c1, { pr: daPr }))), /pr_sem_a_entrega.*GM-1/);
  assert.deepEqual(todos(c1), antes);
  const c2 = cenaCom('xy/');
  passou(encerrar(c2, 'GM-1,GM-2 10', ghDaPr(10, perderAPr(c2, { pr: daPr }))));
  assert.deepEqual(['GM-1', 'GM-2'].map((id) => encerradas(c2, id).length), [1, 1]);
  // com o commit na base, a pasta do próprio plano: x/ casa com x/a.ts e não com xy/a.ts
  const dir = repo();
  entregaCom(dir, 'PBI-1', ['x/']);
  cena(dir);
  bloqueou(encerrar(dir, 'PBI-1 10', ghFalso({ 10: prJson(10, squash(dir, ['xy/a.ts'])) })), /pr_sem_a_entrega/);
  passou(encerrar(dir, 'PBI-1 11', ghFalso({ 11: prJson(11, squash(dir, ['x/a.ts'])) })));
  assert.equal(encerradas(dir, 'PBI-1').length, 1);
});

test('encerrar-plano-de-outra: plano.json com `entrega` diferente da pasta ⇒ plano_invalido, nada gravado, sem gh', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  writeFileSync(join(dirDe(dir, 'PBI-1'), 'plano.json'), planoJson('PBI-2', arquivosDe('PBI-1', 1)));
  cena(dir);
  const pr = squash(dir, arquivosDe('PBI-1', 1));
  const gh = ghFalso({ 10: prJson(10, pr) });
  const antes = todos(dir);
  assert.match(bloqueou(encerrar(dir, 'PBI-1 10', gh), /plano_invalido/), /PBI-1.*PBI-2/);
  assert.deepEqual(todos(dir), antes);
  assert.equal(gh.chamadas().length, 0);
  // o de outra pasta também não conta como plano de ninguém: o lote cai do mesmo jeito
  entrega(dir, 'PBI-3', 3);
  bloqueou(encerrar(dir, 'PBI-1,PBI-3 10', gh), /plano_invalido/);
  assert.equal(gh.chamadas().length, 0);
});

test('encerrar-pasta-so-leitura-volta: a pasta que o teste deixa sem gravação volta a ser gravável mesmo se a asserção falhar', () => {
  if (process.getuid?.() === 0) return;
  const pasta = tmp('enc-leitura-');
  assert.throws(() => comPastaSoLeitura(pasta, () => { throw new Error('a asserção falhou'); }), /a asserção falhou/);
  assert.doesNotThrow(() => accessSync(pasta, fsConstants.W_OK), 'a pasta voltou a aceitar gravação');
});

test('encerrar-git-travado-no-conteudo: o git que trava no diff --raw ou no log da prova pelo conteúdo é cortado no limite, recusa pr_nao_conferido, nada gravado, dentro do prazo do hook', () => {
  for (const travar of [['diff'], ['log']]) {
    const dir = repo();
    entrega(dir, 'PBI-1', 3);
    cena(dir);
    const pr = perderAPr(dir, { pr: { 'src/PBI-1-2.ts': 'a\n' } });
    const antes = todos(dir);
    const r = encerrar(dir, 'PBI-1 10', ghDaPr(10, pr), { pathExtra: [gitTravado(travar)], prazoPadrao: true });
    bloqueou(r, /pr_nao_conferido.*git.*expirou/);
    assert.ok(r.ms < 6500, `${travar}: o hook levou ${Math.round(r.ms)} ms`);
    assert.deepEqual(todos(dir), antes);
  }
});

test('encerrar-so-a-origin-quando-ela-existe: o conteúdo é lido em origin/<base> quando ela existe; commit local não publicado não prova a PR perdida da origin; a local só vale sem origin', () => {
  const daPr = { 'src/PBI-1-2.ts': 'a\n' };
  const montar = () => { const dir = repo(); entrega(dir, 'PBI-1', 3); cena(dir); return { dir, pr: perderAPr(dir, { pr: daPr, release: { 'release.txt': 'r\n' } }) }; };
  // origin sem a PR, local com 1 commit não publicado com o mesmo conteúdo ⇒ recusa
  const a = montar();
  commitar(a.dir, daPr, 'só local, não publicado', iso(-10 * MIN));
  const antes = todos(a.dir);
  bloqueou(encerrar(a.dir, 'PBI-1 10', ghDaPr(10, a.pr)), /pr_fora_da_base/);
  assert.deepEqual(todos(a.dir), antes);
  assert.equal(encerradas(a.dir, 'PBI-1').length, 0);
  // o contrário: a origin tem o conteúdo, a local ficou para trás ⇒ vale
  const b = montar();
  commitar(b.dir, daPr, 'publicado', iso(-10 * MIN));
  g(b.dir, 'push', '-q', 'origin', 'main');
  g(b.dir, 'reset', '-q', '--hard', 'HEAD~1');
  passou(encerrar(b.dir, 'PBI-1 10', ghDaPr(10, b.pr)));
  assert.equal(encerradas(b.dir, 'PBI-1').length, 1);
  // sem origin/<base>: a local vale (como na 2.8.4)
  const c = montar();
  commitar(c.dir, daPr, 'só local', iso(-10 * MIN));
  g(c.dir, 'update-ref', '-d', 'refs/remotes/origin/main');
  passou(encerrar(c.dir, 'PBI-1 10', ghDaPr(10, c.pr)));
  assert.equal(encerradas(c.dir, 'PBI-1').length, 1);
});

/** Cena curta da PR perdida (1 arquivo, release com o mesmo conteúdo): com o git que falha num subcomando o hook recusa; com o git de verdade grava. */
const cenaDaPrPerdida = () => { const dir = repo(); entrega(dir, 'PBI-1', 3); cena(dir); return { dir, pr: perderAPr(dir, { pr: { 'src/PBI-1-2.ts': 'a\n' } }) }; };
/** O git de `sub` sai com cada `rc`: pr_nao_conferido com o rc e a mensagem, nunca pr_fora_da_base nem "clone raso"; nada gravado. O mesmo cenário com o git de verdade grava (1º, antes das recusas). */
function recusaPeloRc(sub, texto) {
  const ok = cenaDaPrPerdida();
  passou(encerrar(ok.dir, 'PBI-1 10', ghDaPr(10, ok.pr)));
  assert.equal(encerradas(ok.dir, 'PBI-1').length, 1, 'rc 0: grava');
  for (const rc of [1, 128]) {
    const { dir, pr } = cenaDaPrPerdida();
    const antes = todos(dir);
    const razao = bloqueou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr), { pathExtra: [gitQueFalha(sub, rc, `boom do ${sub}`)] }), /pr_nao_conferido/);
    assert.match(razao, new RegExp(`${texto}.*rc ${rc}.*boom do ${sub}`), `${sub} rc ${rc}`);
    assert.doesNotMatch(razao, /pr_fora_da_base|unshallow|raso/, `${sub} rc ${rc}: falha do git não é "a PR não entrou", nem clone raso`);
    assert.deepEqual(todos(dir), antes, `${sub} rc ${rc}: nada gravado`);
  }
}
test('encerrar-rc-do-diff: o git diff da prova pelo conteúdo que sai com rc ≠ 0 ⇒ pr_nao_conferido com o rc e a mensagem, nunca pr_fora_da_base; rc 0 grava', () => recusaPeloRc('diff', 'git diff'));
test('encerrar-rc-do-log: o git log da prova pelo conteúdo que sai com rc ≠ 0 ⇒ pr_nao_conferido com o rc e a mensagem, nunca pr_fora_da_base; rc 0 grava', () => recusaPeloRc('log', 'git log da base'));

/** `git` falso na frente do PATH: o subcomando `sub` imprime uma parte que não é de `--raw` (`lixo`) antes da saída verdadeira; o resto vai ao git real. */
function gitComLixo(sub) {
  const dir = tmp('enc-gitlixo-');
  writeFileSync(join(dir, 'git'), `#!/bin/sh\nfor a in "$@"; do case "$a" in ${sub}) printf 'lixo\\0';; esac; done\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  return dir;
}
test('encerrar-saida-do-git-com-lixo: parte que não é de --raw antes da saída do git diff ou do git log é pulada, e o conteúdo prova como sem ela', () => {
  for (const sub of ['diff', 'log']) {
    const { dir, pr } = cenaDaPrPerdida();
    passou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr), { pathExtra: [gitComLixo(sub)] }));
    assert.equal(encerradas(dir, 'PBI-1').length, 1, sub);
  }
});

test('encerrar-plano-que-nao-se-le-diz-o-motivo: o plano.json da entrega sem permissão de leitura ⇒ plano_invalido com o motivo "não leu o plano.json", nunca "tasks não é uma lista"; com a leitura de volta, grava', () => {
  if (process.getuid?.() === 0) return;
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/a.ts']);
  cena(dir);
  const gh = ghDaPr(10, perderAPr(dir, { pr: { 'src/a.ts': 'a\n' } }));
  const plano = join(dirDe(dir, 'GM-1'), 'plano.json');
  chmodSync(plano, 0o000);
  try {
    const razao = bloqueou(encerrar(dir, 'GM-1 10', gh), /plano_invalido/);
    assert.match(razao, /não leu o plano\.json \(EACCES\)/);
  } finally { chmodSync(plano, 0o644); }
  passou(encerrar(dir, 'GM-1 10', gh));
  assert.equal(encerradas(dir, 'GM-1').length, 1);
});

test('encerrar-nenhum-arquivo-provado: a base volta para um commit que não traz nenhum arquivo da PR ⇒ pr_fora_da_base, nada gravado (cena mínima)', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  cena(dir);
  const pr = perderAPr(dir, { pr: { 'src/PBI-1-2.ts': 'a\n' }, release: { 'release.txt': 'r\n' } });
  const antes = todos(dir);
  bloqueou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr)), /pr_fora_da_base/);
  assert.deepEqual(todos(dir), antes);
});

// ───────────── clone raso: a recusa vem ANTES da prova pelo conteúdo, e depois do comando pedido o resultado é o do clone completo ─────────────

/** Remoto que aceita buscar por sha, e um clone `--depth 1` dele (a `main` do remoto como está agora). */
function cloneRasoDe(dir) {
  const bare = g(dir, 'remote', 'get-url', 'origin');
  g(bare, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  const raso = tmp('enc-raso-');
  execFileSync('git', ['clone', '-q', '--depth', '1', `file://${bare}`, raso], { stdio: 'ignore' });
  assert.equal(g(raso, 'rev-parse', '--is-shallow-repository'), 'true');
  return raso;
}
/** A cena do hotfix (a PR leva f.ts, que já estava na main 3 h antes, e feature.ts; a base perde a PR e recebe um merge comum): no clone completo recusa com pr_fora_da_base. */
function cenaDoHotfix() {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  cena(dir);
  const f = 'src/PBI-1-1.ts';
  g(dir, 'checkout', '-q', '-b', 'velha');
  commitar(dir, { 'velha.ts': 'v\n' }, 'branch velha', iso(-120 * MIN));
  g(dir, 'checkout', '-q', '-b', 'pr-perdida', 'main');
  const oid = commitar(dir, { [f]: 'hotfix\n', 'src/feature.ts': 'feature\n' }, 'a PR', iso(-60 * MIN));
  g(dir, 'checkout', '-q', 'main');
  commitar(dir, { [f]: 'hotfix\n' }, 'hotfix direto na main', iso(-180 * MIN));
  gEm(dir, iso(-20 * MIN), 'merge', '-q', '--no-ff', '-m', 'merge comum da branch velha', 'velha');
  g(dir, 'push', '-q', 'origin', 'main');
  g(dir, 'push', '-q', 'origin', `${oid}:refs/heads/pr-perdida`);
  g(dir, 'push', '-q', 'origin', ':refs/heads/pr-perdida');
  return { dir, pr: { oid, caminhos: [f, 'src/feature.ts'], commits: 1, mergedAt: iso(-60 * MIN) } };
}

test('encerrar-raso-hotfix: clone --depth 1 + git fetch origin <sha> (sem --depth) ⇒ recusa pedindo --unshallow, nada gravado; depois do unshallow o resultado é o do clone completo (pr_fora_da_base)', () => {
  const { dir, pr } = cenaDoHotfix();
  const completo = bloqueou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr)), /pr_fora_da_base/);
  assert.doesNotMatch(completo, /unshallow/);
  const raso = cloneRasoDe(dir);
  g(raso, 'fetch', '-q', 'origin', pr.oid);
  assert.doesNotThrow(() => g(raso, 'rev-parse', '--verify', '-q', `${pr.oid}^`), 'o fetch do sha trouxe o pai do merge: o diff sairia com rc 0');
  const antes = todos(raso);
  const razao = bloqueou(encerrar(raso, 'PBI-1 10', ghDaPr(10, pr)), /pr_nao_conferido/);
  assert.ok(razao.includes('git fetch --unshallow') && /raso/.test(razao), razao);
  assert.deepEqual(todos(raso), antes, 'nada gravado');
  assert.equal(encerradas(raso, 'PBI-1').length, 0);
  g(raso, 'fetch', '-q', '--unshallow', 'origin');
  bloqueou(encerrar(raso, 'PBI-1 10', ghDaPr(10, pr)), /pr_fora_da_base/);
  assert.deepEqual(todos(raso), antes, 'depois do unshallow: o do clone completo, nada gravado');
});

test('encerrar-raso-base-intacta: base não reescrita com o merge atrás do corte do clone raso ⇒ recusa pedindo --unshallow (e não "a base foi reescrita"); depois do unshallow o commit é ancestral e grava pelo caminho de hoje', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  cena(dir);
  const pr = squash(dir, ['src/PBI-1-2.ts']);
  gravar(dir, ['depois-1.txt'], 'depois 1'); gravar(dir, ['depois-2.txt'], 'depois 2');
  g(dir, 'push', '-q', 'origin', 'main');
  const raso = cloneRasoDe(dir);
  g(raso, 'fetch', '-q', 'origin', pr.oid);
  const gh = ghFalso({ 10: prJson(10, pr) });
  const antes = todos(raso);
  const razao = bloqueou(encerrar(raso, 'PBI-1 10', gh), /pr_nao_conferido/);
  assert.ok(razao.includes('git fetch --unshallow') && !/reescrita|conteúdo/.test(razao), razao);
  assert.deepEqual(todos(raso), antes);
  g(raso, 'fetch', '-q', '--unshallow', 'origin');
  const msg = passou(encerrar(raso, 'PBI-1 10', gh));
  assert.doesNotMatch(msg, /pelo conteúdo/, 'a base não foi reescrita: a prova é a de hoje');
  assert.equal(encerradas(raso, 'PBI-1').length, 1);
});

test('encerrar-raso-commit-ausente: clone --depth 1 sem o commit do merge ⇒ a recusa diz --unshallow (não o fetch do sha); depois dele, se o commit ainda falta, diz o fetch do sha, e depois dele grava como no clone completo', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  cena(dir);
  const pr = perderAPrNumCloneSemOCommit(dir, { pr: { 'src/PBI-1-2.ts': 'a\n' } });
  const raso = cloneRasoDe(dir);
  assert.throws(() => g(raso, 'cat-file', '-e', `${pr.oid}^{commit}`), 'o clone raso não tem o commit');
  const gh = ghDaPr(10, pr);
  const antes = todos(raso);
  const r1 = bloqueou(encerrar(raso, 'PBI-1 10', gh), /pr_nao_conferido/);
  assert.ok(r1.includes('git fetch --unshallow') && !r1.includes(`git fetch origin ${pr.oid}`), r1);
  assert.deepEqual(todos(raso), antes, 'nada gravado');
  g(raso, 'fetch', '-q', '--unshallow', 'origin');
  const r2 = bloqueou(encerrar(raso, 'PBI-1 10', gh), /pr_nao_conferido/);
  assert.ok(r2.includes(`git fetch origin ${pr.oid}`) && !r2.includes('unshallow'), `depois do unshallow o clone é completo: ${r2}`);
  g(raso, 'fetch', '-q', 'origin', pr.oid);
  passou(encerrar(raso, 'PBI-1 10', gh));
  assert.equal(encerradas(raso, 'PBI-1').length, 1);
});

test('encerrar-raso-conferencia-falha: o git rev-parse --is-shallow-repository que sai com rc ≠ 0 ⇒ pr_nao_conferido com o rc, nunca "não é raso" (a PR perdida do mesmo cenário grava com o git de verdade)', () => {
  const ok = cenaDaPrPerdida();
  passou(encerrar(ok.dir, 'PBI-1 10', ghDaPr(10, ok.pr)));
  const { dir, pr } = cenaDaPrPerdida();
  const antes = todos(dir);
  const razao = bloqueou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr), { pathExtra: [gitQueFalha('--is-shallow-repository', 128, 'boom do raso')] }), /pr_nao_conferido/);
  assert.match(razao, /is-shallow-repository.*rc 128.*boom do raso/);
  assert.deepEqual(todos(dir), antes);
  // rc 0 sem dizer true nem false (saída vazia): também não sei, e não vira "não é raso"
  const vazio = cenaDaPrPerdida();
  const antesVazio = todos(vazio.dir);
  const razao2 = bloqueou(encerrar(vazio.dir, 'PBI-1 10', ghDaPr(10, vazio.pr), { pathExtra: [gitQueFalha('--is-shallow-repository', 0, 'nada')] }), /pr_nao_conferido/);
  assert.match(razao2, /não disse true nem false/);
  assert.deepEqual(todos(vazio.dir), antesVazio);
});

test('encerrar-clone-raso: o pai do commit do merge falta no clone ⇒ pr_nao_conferido que diz que o clone é raso e traz `git fetch --unshallow`; depois do comando, o mesmo comando grava', () => {
  const dir = repo();
  entrega(dir, 'PBI-1', 3);
  cena(dir);
  const pr = perderAPr(dir, { pr: { 'src/PBI-1-2.ts': 'a\n' } });
  const bare = g(dir, 'remote', 'get-url', 'origin');
  g(bare, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  const raso = tmp('enc-raso-');
  execFileSync('git', ['clone', '-q', '--depth', '1', `file://${bare}`, raso], { stdio: 'ignore' });
  execFileSync('git', ['-C', raso, 'fetch', '-q', '--depth', '1', 'origin', pr.oid], { stdio: 'ignore' });
  assert.equal(g(raso, 'rev-parse', '--is-shallow-repository'), 'true');
  assert.throws(() => g(raso, 'rev-parse', '--verify', '-q', `${pr.oid}^`), 'falta o pai do commit do merge');
  const gh = ghDaPr(10, pr);
  const antes = todos(raso);
  const razao = bloqueou(encerrar(raso, 'PBI-1 10', gh), /pr_nao_conferido/);
  assert.match(razao, /raso/);
  assert.ok(razao.includes('git fetch --unshallow'), razao);
  assert.deepEqual(todos(raso), antes);
  g(raso, 'fetch', '-q', '--unshallow', 'origin');
  passou(encerrar(raso, 'PBI-1 10', gh));
  assert.equal(encerradas(raso, 'PBI-1').length, 1);
});

test('encerrar-plano-de-outra-que-nao-se-le: pasta de outra entrega sem permissão de leitura, ou .harness/entregas sem listagem ⇒ só o plano.json prova (a dúvida não prova); com a leitura de volta, o mesmo comando grava', () => {
  if (process.getuid?.() === 0) return;
  const daPr = { 'src/a.ts': 'a\n', 'src/b.ts': 'b\n' };
  const montar = () => {
    const dir = repo();
    entregaCom(dir, 'GM-1', ['src/a.ts']);
    entregaCom(dir, 'GM-2', ['src/b.ts']);
    entregaCom(dir, 'GM-9', ['src/z.ts']);
    cena(dir);
    return { dir, gh: ghDaPr(10, perderAPr(dir, { pr: daPr })) };
  };
  for (const [nome, alvo, modo, citada] of [['pasta de outra entrega', (d) => dirDe(d, 'GM-9'), 0o000, /GM-9/], ['.harness/entregas sem listagem', (d) => join(d, '.harness', 'entregas'), 0o311, /\.harness\/entregas/]]) {
    const { dir, gh } = montar();
    const antes = todos(dir);
    const razao = comPastaSoLeitura(alvo(dir), () => bloqueou(encerrar(dir, 'GM-1,GM-2 10', gh), /pr_sem_a_entrega/), modo);
    assert.match(razao, citada, nome);
    assert.match(razao, /ilegível/, nome);
    assert.deepEqual(todos(dir), antes, `${nome}: nada gravado`);
    passou(encerrar(dir, 'GM-1,GM-2 10', gh));
    assert.deepEqual(['GM-1', 'GM-2'].map((id) => encerradas(dir, id).length), [1, 1], `${nome}: com a leitura de volta grava`);
  }
});

test('encerrar-plano-de-outra-e-link: pasta de outra entrega que é link simbólico (para pasta ou quebrado) ⇒ ilegível, só o plano.json prova; link para arquivo não é entrega e não muda nada', () => {
  const daPr = { 'src/a.ts': 'a\n', 'src/b.ts': 'b\n' };
  const montar = (fazerLink) => {
    const dir = repo();
    entregaCom(dir, 'GM-1', ['src/a.ts']);
    entregaCom(dir, 'GM-2', ['src/b.ts']);
    entregaCom(dir, 'GM-9', ['src/a.ts']);
    fazerLink(dirDe(dir, 'GM-9'));
    cena(dir);
    return { dir, gh: ghDaPr(10, perderAPr(dir, { pr: daPr })) };
  };
  const paraPasta = (d) => { const fora = join(tmp('enc-link-'), 'GM-9'); renameSync(d, fora); symlinkSync(fora, d); };
  const quebrado = (d) => { rmSync(d, { recursive: true }); symlinkSync(join(tmpdir(), 'enc-link-que-nao-existe'), d); };
  for (const [nome, fazerLink] of [['link para pasta', paraPasta], ['link quebrado', quebrado]]) {
    const { dir, gh } = montar(fazerLink);
    assert.ok(lstatSync(dirDe(dir, 'GM-9')).isSymbolicLink(), nome);
    const razao = bloqueou(encerrar(dir, 'GM-1,GM-2 10', gh), /pr_sem_a_entrega/);
    assert.match(razao, /GM-9.*ilegível/, nome);
    assert.deepEqual(['GM-1', 'GM-2'].map((id) => readdirSync(dirDe(dir, id))), [['plano.json'], ['plano.json']], `${nome}: nada gravado`);
  }
  // link para ARQUIVO: não é entrega (como arquivo solto); a pasta de GM-9 some e o resto prova como sem ela
  const { dir, gh } = montar((d) => { rmSync(d, { recursive: true }); symlinkSync(join(dirname(dirname(dirname(d))), 'harness.config.json'), d); });
  passou(encerrar(dir, 'GM-1,GM-2 10', gh));
  assert.deepEqual(['GM-1', 'GM-2'].map((id) => encerradas(dir, id).length), [1, 1]);
});

test('encerrar-plano-de-outra-link-quebrado: plano.json de outra entrega que é link simbólico quebrado ⇒ ilegível (só o plano.json prova); sem o arquivo de verdade ele é só ausente e não restringe', () => {
  const daPr = { 'src/a.ts': 'a\n', 'src/b.ts': 'b\n' };
  const montar = (plano9) => {
    const dir = repo();
    entregaCom(dir, 'GM-1', ['src/a.ts']);
    entregaCom(dir, 'GM-2', ['src/b.ts']);
    const d9 = entregaCom(dir, 'GM-9', ['src/a.ts']);
    rmSync(join(d9, 'plano.json'));
    plano9(join(d9, 'plano.json'));
    cena(dir);
    return { dir, gh: ghDaPr(10, perderAPr(dir, { pr: daPr })) };
  };
  const { dir, gh } = montar((p) => symlinkSync(join(tmpdir(), 'enc-link-que-nao-existe'), p));
  assert.ok(lstatSync(join(dirDe(dir, 'GM-9'), 'plano.json')).isSymbolicLink());
  const razao = bloqueou(encerrar(dir, 'GM-1,GM-2 10', gh), /pr_sem_a_entrega/);
  assert.match(razao, /GM-9.*ilegível/);
  assert.deepEqual(['GM-1', 'GM-2'].map((id) => readdirSync(dirDe(dir, id))), [['plano.json'], ['plano.json']], 'nada gravado');
  // controle: a pasta de GM-9 sem plano.json nenhum é só ausente, e o arquivo que ela citaria prova
  const livre = montar(() => {});
  passou(encerrar(livre.dir, 'GM-1,GM-2 10', livre.gh));
  assert.deepEqual(['GM-1', 'GM-2'].map((id) => encerradas(livre.dir, id).length), [1, 1]);
});

test('encerrar-raso-conferencia-falha-sem-o-commit: o rev-parse do clone raso que sai com rc 128 ou sem dizer true nem false, com o commit do merge ausente ⇒ pr_nao_conferido com a causa, sem mandar o fetch do sha', () => {
  const montar = () => { const dir = repo(); entrega(dir, 'PBI-1', 3); cena(dir); return { dir, pr: perderAPrNumCloneSemOCommit(dir, { pr: { 'src/PBI-1-2.ts': 'a\n' } }) }; };
  for (const [rc, causa] of [[128, /is-shallow-repository.*rc 128.*boom do raso/], [0, /não disse true nem false/]]) {
    const { dir, pr } = montar();
    const antes = todos(dir);
    const razao = bloqueou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr), { pathExtra: [gitQueFalha('--is-shallow-repository', rc, 'boom do raso')] }), /pr_nao_conferido/);
    assert.match(razao, causa, `rc ${rc}`);
    assert.ok(!razao.includes('git fetch origin'), `rc ${rc}: sem a causa dita, mandar o fetch do sha seria chute: ${razao}`);
    assert.deepEqual(todos(dir), antes, `rc ${rc}: nada gravado`);
  }
  // controle: o mesmo cenário (commit ausente) com o git de verdade pede o fetch do sha e, feito o fetch, grava
  const { dir, pr } = montar();
  bloqueou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr)), new RegExp(`git fetch origin ${pr.oid}`));
  g(dir, 'fetch', '-q', 'origin', pr.oid);
  passou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr)));
  assert.equal(encerradas(dir, 'PBI-1').length, 1);
});

test('encerrar-raso-conferencia-trava: o git que trava no rev-parse do clone raso, com o commit ausente ou fora da base, é cortado no limite ⇒ pr_nao_conferido (expirou), nada gravado, dentro do prazo do hook', () => {
  const ausente = () => { const dir = repo(); entrega(dir, 'PBI-1', 3); cena(dir); return { dir, pr: perderAPrNumCloneSemOCommit(dir, { pr: { 'src/PBI-1-2.ts': 'a\n' } }) }; };
  for (const [nome, montar] of [['commit ausente', ausente], ['fora da base', cenaDaPrPerdida]]) {
    const { dir, pr } = montar();
    const antes = todos(dir);
    const r = encerrar(dir, 'PBI-1 10', ghDaPr(10, pr), { pathExtra: [gitTravado(['--is-shallow-repository'])], prazoPadrao: true });
    bloqueou(r, /pr_nao_conferido.*git.*expirou/);
    assert.ok(r.ms < 6500, `${nome}: o hook levou ${Math.round(r.ms)} ms`);
    assert.deepEqual(todos(dir), antes, `${nome}: nada gravado`);
  }
  // controle: o mesmo cenário (fora da base) com o git de verdade grava
  const ok = cenaDaPrPerdida();
  passou(encerrar(ok.dir, 'PBI-1 10', ghDaPr(10, ok.pr)));
  assert.equal(encerradas(ok.dir, 'PBI-1').length, 1);
});

// ───────────── GM-36 T9 r5: cada cláusula da prova pelo conteúdo, trocada por uma parecida e errada, derruba um teste ─────────────

test('encerrar-mesmo-caminho: o mesmo conteúdo entra na base noutro caminho e o caminho da PR não entra ⇒ pr_fora_da_base, nada gravado; no caminho certo grava', () => {
  const montar = (release) => { const dir = repo(); entregaCom(dir, 'GM-1', ['src/a.ts']); cena(dir); return { dir, pr: perderAPr(dir, { pr: { 'src/a.ts': 'igual\n' }, release }) }; };
  const outro = montar({ 'outro/b.ts': 'igual\n' });
  const antes = todos(outro.dir);
  bloqueou(encerrar(outro.dir, 'GM-1 10', ghDaPr(10, outro.pr)), /pr_fora_da_base/);
  assert.deepEqual(todos(outro.dir), antes);
  const certo = montar({ 'src/a.ts': 'igual\n' });
  passou(encerrar(certo.dir, 'GM-1 10', ghDaPr(10, certo.pr)));
  assert.equal(encerradas(certo.dir, 'GM-1').length, 1);
});

test('encerrar-release-por-merge-commit: o conteúdo da PR chega à base por um merge commit (--no-ff) na linha principal ⇒ prova (a base lê o diff do merge contra o 1º pai)', () => {
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/a.ts']);
  cena(dir);
  const pr = perderAPr(dir, { pr: { 'src/a.ts': 'a\n' }, release: { 'nada.txt': 'n\n' } });
  g(dir, 'checkout', '-q', '-b', 'release');
  commitar(dir, { 'src/a.ts': 'a\n' }, 'release', iso(-20 * MIN));
  g(dir, 'checkout', '-q', 'main');
  gEm(dir, iso(-10 * MIN), 'merge', '-q', '--no-ff', '-m', 'release', 'release');
  g(dir, 'push', '-q', 'origin', 'main');
  passou(encerrar(dir, 'GM-1 10', ghDaPr(10, pr)));
  assert.equal(encerradas(dir, 'GM-1').length, 1);
});

test('encerrar-entrou-nao-se-ainda-esta: o arquivo da release muda de novo na base depois dela ⇒ segue provando (a prova olha o que entrou depois do merge, não o que está lá hoje)', () => {
  const { dir, pr } = cenaDaPrPerdida();
  commitar(dir, { 'src/PBI-1-2.ts': 'mudou depois\n' }, 'mudança posterior', iso(-10 * MIN));
  g(dir, 'push', '-q', 'origin', 'main');
  passou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr)));
  assert.equal(encerradas(dir, 'PBI-1').length, 1);
});

test('encerrar-comum-antes-do-so-dela: o arquivo comum a outro plano vem ANTES do arquivo só dela na PR ⇒ grava pelo só dela (vale 1 arquivo que nenhum outro plano cita, em qualquer posição)', () => {
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/comum.ts', 'src/z.ts']);
  entregaCom(dir, 'GM-9', ['src/comum.ts']);
  cena(dir);
  const pr = perderAPr(dir, { pr: { 'src/comum.ts': 'c\n', 'src/z.ts': 'z\n' } });
  assert.match(passou(encerrar(dir, 'GM-1 10', ghDaPr(10, pr))), /GM-1: src\/z\.ts/);
});

test('encerrar-rename-no-diff: a PR renomeia um arquivo e só o nome novo é do plano ⇒ prova pelo nome novo (o git diff da PR não detecta renomeação: o caminho novo entra inteiro)', () => {
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/novo.ts']);
  commitar(dir, { 'src/velho.ts': 'linha 1\nlinha 2\nlinha 3\n' }, 'velho', iso(-200 * MIN));
  cena(dir);
  const pr = perderAPr(dir, { pr: { 'src/velho.ts': null, 'src/novo.ts': 'linha 1\nlinha 2\nlinha 3\n' } });
  passou(encerrar(dir, 'GM-1 10', ghDaPr(10, pr)));
  assert.equal(encerradas(dir, 'GM-1').length, 1);
});

test('encerrar-aviso-plano-de-outra-fora-da-base: a PR traz o plano.json de outra entrega e ele não chegou à base ⇒ o aviso sai; a PR traz o plano.json dela e o de outra ⇒ sem aviso', () => {
  const montar = (daPr) => { const dir = repo(); entregaCom(dir, 'GM-1', ['src/a.ts']); cena(dir); return { dir, pr: perderAPr(dir, { pr: daPr, release: { 'src/a.ts': 'a\n' } }) }; };
  const so = montar({ 'src/a.ts': 'a\n', [noPlano('GM-9')]: planoJson('GM-9', ['src/z.ts']) });
  assert.match(passou(encerrar(so.dir, 'GM-1 10', ghDaPr(10, so.pr))), /aviso: a PR traz o plano\.json de GM-9 e não o de GM-1/);
  const os2 = montar({ 'src/a.ts': 'a\n', [noPlano('GM-1')]: planoJson('GM-1', ['src/a.ts', 'src/c.ts']), [noPlano('GM-9')]: planoJson('GM-9', ['src/z.ts']) });
  assert.doesNotMatch(passou(encerrar(os2.dir, 'GM-1 10', ghDaPr(10, os2.pr))), /aviso/);
});

test('encerrar-aviso-so-do-plano-json: só o plano.json de `.harness/entregas/<id>/` conta para o aviso; plano.json.bak e plano.json de pasta aninhada em outro lugar não avisam', () => {
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/a.ts']);
  cena(dir);
  const pr = squash(dir, ['src/a.ts', '.harness/entregas/GM-9/plano.json.bak', 'x/.harness/entregas/GM-8/plano.json']);
  const msg = passou(encerrar(dir, 'GM-1 10', ghFalso({ 10: prJson(10, pr) })));
  assert.doesNotMatch(msg, /aviso/, msg);
  assert.equal(encerradas(dir, 'GM-1').length, 1);
});

test('encerrar-comum-o-primeiro-da-pr: a entrega só tem arquivos comuns a outra do lote ⇒ a resposta diz o PRIMEIRO deles, na ordem da PR, marcado como comum', () => {
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/c1.ts', 'src/c2.ts']);
  entregaCom(dir, 'GM-2', ['src/c1.ts', 'src/c2.ts']);
  cena(dir);
  const pr = squash(dir, ['src/c1.ts', 'src/c2.ts']);
  const msg = passou(encerrar(dir, 'GM-1,GM-2 10', ghFalso({ 10: prJson(10, pr) })));
  assert.match(msg, /GM-1: src\/c1\.ts \(arquivo comum a outra entrega do lote\)/, msg);
  assert.match(msg, /GM-2: src\/c1\.ts \(arquivo comum a outra entrega do lote\)/, msg);
});

test('encerrar-raso-saida-que-nao-e-true-nem-false: o rev-parse do clone raso que sai com rc 0 e um texto que não é true nem false ⇒ pr_nao_conferido, nada gravado (só true e false são resposta)', () => {
  const { dir, pr } = cenaDaPrPerdida();
  const falso = tmp('enc-gittexto-');
  writeFileSync(join(falso, 'git'), `#!/bin/sh\nfor a in "$@"; do case "$a" in --is-shallow-repository) echo "talvez"; exit 0;; esac; done\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(falso, 'git'), 0o755);
  const antes = todos(dir);
  bloqueou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr), { pathExtra: [falso] }), /não disse true nem false/);
  assert.deepEqual(todos(dir), antes);
  // controle: o mesmo cenário com o git de verdade (false) grava
  passou(encerrar(dir, 'PBI-1 10', ghDaPr(10, pr)));
  assert.equal(encerradas(dir, 'PBI-1').length, 1);
});

test('encerrar-plano-sem-entrega: plano.json sem o campo `entrega` ⇒ plano_invalido, nada gravado (o campo ausente não vale como a pasta)', () => {
  const dir = repo();
  const d = entregaCom(dir, 'GM-1', ['src/a.ts']);
  const p = JSON.parse(readFileSync(join(d, 'plano.json'), 'utf8'));
  delete p.entrega;
  writeFileSync(join(d, 'plano.json'), JSON.stringify(p));
  cena(dir);
  const pr = perderAPr(dir, { pr: { 'src/a.ts': 'a\n' } });
  const antes = todos(dir);
  bloqueou(encerrar(dir, 'GM-1 10', ghDaPr(10, pr)), /plano_invalido/);
  assert.deepEqual(todos(dir), antes);
  // controle: com o campo `entrega` igual à pasta, o mesmo plano grava
  writeFileSync(join(d, 'plano.json'), planoJson('GM-1', ['src/a.ts']));
  passou(encerrar(dir, 'GM-1 10', ghDaPr(10, pr)));
  assert.equal(encerradas(dir, 'GM-1').length, 1);
});

/** Repositório com `--object-format=sha256` (e remoto bare igual) em `main`, como `repo()`. */
function repoSha256() {
  const dir = tmp('enc-sha256-');
  g(dir, 'init', '-q', '--object-format=sha256', '-b', 'main');
  mkdirSync(join(dir, 'docs', 'cards'), { recursive: true });
  writeFileSync(join(dir, 'harness.config.json'), `${JSON.stringify({ fluxo: { mapeamento: { FL1: 'docs/cards' } } })}\n`);
  g(dir, 'add', '-A'); g(dir, 'commit', '-q', '-m', 'base');
  const bare = tmp('enc-sha256-origin-');
  g(bare, 'init', '-q', '--bare', '--object-format=sha256', '-b', 'main');
  g(dir, 'remote', 'add', 'origin', bare); g(dir, 'push', '-q', 'origin', 'main');
  return dir;
}
test('encerrar-blob-vazio-sha256: repositório com --object-format=sha256 e só arquivo vazio em comum ⇒ pr_fora_da_base (o blob vazio de sha256 também não prova)', () => {
  const dir = repoSha256();
  entregaCom(dir, 'GM-1', ['src/a.ts']);
  cena(dir);
  const pr = perderAPr(dir, { pr: { 'src/a.ts': '' } });
  const antes = todos(dir);
  bloqueou(encerrar(dir, 'GM-1 10', ghDaPr(10, pr)), /pr_fora_da_base/);
  assert.deepEqual(todos(dir), antes);
  // controle: no mesmo tipo de repositório, a release traz o conteúdo (blob de 64 caracteres) ⇒ prova
  const ok = repoSha256();
  entregaCom(ok, 'GM-1', ['src/a.ts']);
  cena(ok);
  passou(encerrar(ok, 'GM-1 10', ghDaPr(10, perderAPr(ok, { pr: { 'src/a.ts': 'a\n' } }))));
  assert.equal(encerradas(ok, 'GM-1').length, 1);
});

test('encerrar-apagado-sha256: repositório sha256, a PR apaga o arquivo e a base também ⇒ pr_fora_da_base (o oid nulo de sha256, 64 zeros, não prova)', () => {
  const dir = repoSha256();
  entregaCom(dir, 'GM-1', ['src/a.ts']);
  commitar(dir, { 'src/a.ts': 'existia\n' }, 'arquivo que depois some', iso(-200 * MIN));
  cena(dir);
  const pr = perderAPr(dir, { pr: { 'src/a.ts': null } });
  const antes = todos(dir);
  bloqueou(encerrar(dir, 'GM-1 10', ghDaPr(10, pr)), /pr_fora_da_base/);
  assert.deepEqual(todos(dir), antes);
});

test('encerrar-raso-so-com-a-origin: clone raso sem a base local (só origin/<base>) com o commit fora da base ⇒ também recusa pedindo --unshallow', () => {
  const { dir, pr } = cenaDoHotfix();
  const raso = cloneRasoDe(dir);
  g(raso, 'fetch', '-q', 'origin', pr.oid);
  g(raso, 'checkout', '-q', '--detach');
  g(raso, 'branch', '-q', '-D', 'main');
  assert.throws(() => g(raso, 'rev-parse', '--verify', '-q', 'refs/heads/main'), 'sem a main local');
  const antes = todos(raso);
  const razao = bloqueou(encerrar(raso, 'PBI-1 10', ghDaPr(10, pr)), /pr_nao_conferido/);
  assert.ok(razao.includes('git fetch --unshallow'), razao);
  assert.deepEqual(todos(raso), antes);
});

test('encerrar-plano-entrega-de-outra-caixa: plano.json com `entrega` igual à pasta só na caixa (gm-1 na pasta GM-1) ⇒ plano_invalido, nada gravado (o campo é comparado inteiro)', () => {
  const dir = repo();
  const d = entregaCom(dir, 'GM-1', ['src/a.ts']);
  writeFileSync(join(d, 'plano.json'), planoJson('gm-1', ['src/a.ts']));
  cena(dir);
  const pr = perderAPr(dir, { pr: { 'src/a.ts': 'a\n' } });
  const antes = todos(dir);
  bloqueou(encerrar(dir, 'GM-1 10', ghDaPr(10, pr)), /plano_invalido/);
  assert.deepEqual(todos(dir), antes);
  // controle: com a caixa certa (GM-1) o mesmo plano grava
  writeFileSync(join(d, 'plano.json'), planoJson('GM-1', ['src/a.ts']));
  passou(encerrar(dir, 'GM-1 10', ghDaPr(10, pr)));
  assert.equal(encerradas(dir, 'GM-1').length, 1);
});

test('encerrar-troca-por-link-simbolico: a PR troca um arquivo por link simbólico (status T do --raw) e a release também ⇒ prova', () => {
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/a.ts']);
  commitar(dir, { 'src/a.ts': 'arquivo\n' }, 'antes', iso(-200 * MIN));
  cena(dir);
  const troca = (em) => { rmSync(join(dir, 'src', 'a.ts')); symlinkSync('b.ts', join(dir, 'src', 'a.ts')); g(dir, 'add', '-A'); gEm(dir, em, 'commit', '-q', '-m', 'troca'); return g(dir, 'rev-parse', 'HEAD'); };
  const oid = troca(iso(-60 * MIN));
  g(dir, 'push', '-q', 'origin', 'main');
  g(dir, 'reset', '-q', '--hard', `${oid}^`);
  troca(iso(-30 * MIN));
  g(dir, 'push', '-q', 'origin', '-f', 'main');
  passou(encerrar(dir, 'GM-1 10', ghDaPr(10, { oid, caminhos: ['src/a.ts'], commits: 1, mergedAt: iso(-60 * MIN) })));
  assert.equal(encerradas(dir, 'GM-1').length, 1);
});

test('encerrar-plano-da-pr-que-nao-chegou: a PR traz o plano.json dela, que não chegou à base, e só chegou arquivo comum ⇒ pr_sem_a_entrega; com o plano.json na base, grava', () => {
  const montar = (release) => {
    const dir = repo();
    entregaCom(dir, 'GM-1', ['src/comum.ts']);
    entregaCom(dir, 'GM-9', ['src/comum.ts']);
    cena(dir);
    const plano = planoJson('GM-1', ['src/comum.ts', 'src/q.ts']);
    return { dir, pr: perderAPr(dir, { pr: { 'src/comum.ts': 'c\n', [noPlano('GM-1')]: plano }, release: { 'src/comum.ts': 'c\n', ...release(plano) } }) };
  };
  const sem = montar(() => ({}));
  const antes = todos(sem.dir);
  bloqueou(encerrar(sem.dir, 'GM-1 10', ghDaPr(10, sem.pr)), /pr_sem_a_entrega/);
  assert.deepEqual(todos(sem.dir), antes);
  const com = montar((plano) => ({ [noPlano('GM-1')]: plano }));
  passou(encerrar(com.dir, 'GM-1 10', ghDaPr(10, com.pr)));
  assert.equal(encerradas(com.dir, 'GM-1').length, 1);
});

test('encerrar-pulada-conta-como-outro-plano: lote com GM-1 já encerrada por este PR (pulada) e a base reescrita, só o arquivo que as duas citam ⇒ pr_sem_a_entrega com GM-2; se GM-2 tem arquivo só dela, grava', () => {
  const montar = (daPr, planoDe2) => {
    const dir = repo();
    entregaCom(dir, 'GM-1', ['src/comum.ts']);
    entregaCom(dir, 'GM-2', planoDe2);
    cena(dir);
    semear(dir, 'GM-1', 'entrega.encerrada', { entrega: 'GM-1', pr: 10, via: 'dono', mergeado_em: MERGED_AT });
    return { dir, pr: perderAPr(dir, { pr: daPr }) };
  };
  const so = montar({ 'src/comum.ts': 'c\n' }, ['src/comum.ts']);
  const antes = todos(so.dir);
  assert.match(bloqueou(encerrar(so.dir, 'GM-1,GM-2 10', ghDaPr(10, so.pr)), /pr_sem_a_entrega/), /GM-2/);
  assert.deepEqual(todos(so.dir), antes);
  const dela = montar({ 'src/comum.ts': 'c\n', 'src/z.ts': 'z\n' }, ['src/comum.ts', 'src/z.ts']);
  passou(encerrar(dela.dir, 'GM-1,GM-2 10', ghDaPr(10, dela.pr)));
  assert.equal(encerradas(dela.dir, 'GM-2').length, 1);
});

test('encerrar-pulada-com-plano-ilegivel: GM-1 já encerrada por este PR com plano.json ilegível, commit na base ⇒ GM-2 grava e GM-1 segue pulada', () => {
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/a.ts']);
  entregaCom(dir, 'GM-2', ['src/b.ts']);
  writeFileSync(join(dirDe(dir, 'GM-1'), 'plano.json'), '{ não');
  cena(dir);
  semear(dir, 'GM-1', 'entrega.encerrada', { entrega: 'GM-1', pr: 10, via: 'dono', mergeado_em: MERGED_AT });
  const msg = passou(encerrar(dir, 'GM-1,GM-2 10', ghFalso({ 10: prJson(10, squash(dir, ['src/b.ts'])) })));
  assert.match(msg, /puladas.*GM-1/);
  assert.equal(encerradas(dir, 'GM-2').length, 1);
  assert.equal(encerradas(dir, 'GM-1').length, 1, 'a pulada não ganha 2º evento');
});

test('encerrar-raso-sem-o-commit-com-diario: clone raso sem o commit do merge, lote com entrega com diário ⇒ a recusa diz --unshallow e também o comando de 1 entrega; a sem diário não o vê', () => {
  const dir = repo();
  entregaFeita(dir, 'LD-1', 2);
  entrega(dir, 'LD-2', 2);
  cena(dir);
  const pr = perderAPrNumCloneSemOCommit(dir, { pr: { 'src/LD-1-1.ts': 'a\n', 'src/LD-2-1.ts': 'b\n' } });
  const raso = cloneRasoDe(dir);
  const razao = bloqueou(encerrar(raso, 'LD-1,LD-2 10 2.8.5', ghDaPr(10, pr)), /pr_nao_conferido/);
  assert.ok(razao.includes('git fetch --unshallow'), razao);
  assert.ok(razao.includes('/gabarito-mestre:encerrar LD-1 10 2.8.5'), `o comando de 1 entrega da com diário: ${razao}`);
  assert.ok(!razao.includes('/gabarito-mestre:encerrar LD-2 10'), 'a sem diário não vê');
});

test('encerrar-recusa-formato: a recusa do acerto de 1 entrega traz a mensagem sem o id na frente; a do lote traz "<id>: <mensagem>", 1 por falha, separadas por "; "', () => {
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/a.ts']);
  cena(dir);
  const gh = ghFalso({ 10: prJson(10, squash(dir, ['src/a.ts'])) });
  // o acerto de 1 entrega com plano (a prova da PR) que falha: plano ilegível
  const ruim = entregaCom(dir, 'GM-3', ['src/c.ts']);
  writeFileSync(join(ruim, 'plano.json'), '{ não');
  const acerto = bloqueou(encerrar(dir, 'GM-3 10', gh), /plano_invalido/);
  assert.match(acerto, /plano\.json da entrega GM-3 ilegível/);
  assert.doesNotMatch(acerto, /GM-3: plano\.json da entrega GM-3/, 'o acerto de 1 entrega não leva o id na frente');
  const lote3 = bloqueou(encerrar(dir, 'GM-1,GM-3 10', gh), /plano_invalido/);
  assert.match(lote3, /GM-3: plano\.json da entrega GM-3 ilegível/, 'o lote leva o id na frente, mesmo com 1 falha');
  const lote1 = bloqueou(encerrar(dir, 'GM-1,GM-7 10', gh), /entrega_inexistente/);
  assert.match(lote1, /GM-7: a entrega GM-7 não existe/, 'o lote leva o id na frente, mesmo com 1 falha');
  const lote2 = bloqueou(encerrar(dir, 'GM-7,GM-8 10', gh), /entrega_inexistente/);
  assert.match(lote2, /GM-7: a entrega GM-7 não existe.*; GM-8: a entrega GM-8 não existe/, 'as 2 falhas, em ordem, cada uma com o id na frente');
  // controle: a entrega que existe e está na PR grava
  passou(encerrar(dir, 'GM-1 10', gh));
  assert.equal(encerradas(dir, 'GM-1').length, 1);
});

test('encerrar-sem-a-entrega-diz-a-causa: a recusa pr_sem_a_entrega diz a causa de cada modo: com o commit na base, "não mudou o plano.json nem arquivo do plano"; com a base reescrita, "saiu da base e o conteúdo não prova"', () => {
  const montar = () => { const dir = repo(); entregaCom(dir, 'GM-1', ['src/a.ts']); cena(dir); return dir; };
  // os controles que gravam vêm primeiro; as recusas, por último
  const ok1 = montar();
  const ok2 = montar();
  passou(encerrar(ok1, 'GM-1 11', ghFalso({ 11: prJson(11, squash(ok1, ['src/a.ts'])) })));
  passou(encerrar(ok2, 'GM-1 10', ghDaPr(10, perderAPr(ok2, { pr: { 'src/a.ts': 'a\n' } }))));
  assert.deepEqual([ok1, ok2].map((d) => encerradas(d, 'GM-1').length), [1, 1], 'com o arquivo do plano na PR, cada modo grava');
  const conteudo = montar();
  const r2 = bloqueou(encerrar(conteudo, 'GM-1 10', ghDaPr(10, perderAPr(conteudo, { pr: { 'src/z.ts': 'z\n' } }))), /pr_sem_a_entrega/);
  assert.match(r2, /saiu da base e o conteúdo não prova GM-1 \(nenhum arquivo do plano chegou com o mesmo conteúdo\)/);
  assert.doesNotMatch(r2, /não mudou o plano/);
  const caminho = montar();
  const r1 = bloqueou(encerrar(caminho, 'GM-1 10', ghFalso({ 10: prJson(10, squash(caminho, ['src/z.ts'])) })), /pr_sem_a_entrega/);
  assert.match(r1, /o PR #10 não mudou o plano\.json nem arquivo do plano de GM-1/);
  assert.doesNotMatch(r1, /saiu da base/);
});

test('lote-gravacao-recusada-diz-o-motivo: o diário que recusa o evento (ok falso) ou aceita sem gravar (gravado diferente de evento) ⇒ gravacao_parcial com o motivo do diário', async () => {
  for (const [nome, resposta, motivo] of [['recusa', { ok: false, erro: 'sem_espaco' }, /o diário recusou o evento \(sem_espaco\)/], ['aceita sem gravar', { ok: true, gravado: 'duplicado' }, /o diário recusou o evento \(duplicado\)/]]) {
    const { dir, ids, pr } = cenaDoLote(3, 'GR');
    const ghProva = () => ({ status: 0, stdout: JSON.stringify(prJson(10, pr)) });
    let n = 0;
    const append = (d, s, ev) => (++n === 2 ? resposta : diario.append(d, s, ev));
    const r = await encerrarEntrega(dir, `${ids.join(',')} 10`, 'S-dono', { ...SEM_PRAZO, ghProva, append });
    assert.equal(r.erro, 'gravacao_parcial', nome);
    assert.match(r.mensagem, new RegExp(`falhou em ${ids[1]}: `), nome);
    assert.match(r.mensagem, motivo, nome);
    assert.deepEqual(ids.map((id) => encerradas(dir, id).length), [1, 0, 0], nome);
  }
});

test('encerrar-diz-a-versao: o lote e o acerto de 1 entrega com versão dizem a versão na resposta e a gravam no evento; sem versão não dizem nem gravam', () => {
  const montar = () => { const dir = repo(); entregaCom(dir, 'GM-1', ['src/a.ts']); entregaCom(dir, 'GM-2', ['src/b.ts']); cena(dir); return { dir, gh: ghFalso({ 10: prJson(10, squash(dir, ['src/a.ts', 'src/b.ts'])) }) }; };
  // sem versão primeiro; as asserções que dependem da versão ficam por último
  const sem = montar();
  const msg = passou(encerrar(sem.dir, 'GM-1,GM-2 10', sem.gh));
  assert.doesNotMatch(msg, /versão/, msg);
  assert.deepEqual(['GM-1', 'GM-2'].map((id) => 'versao' in encerradas(sem.dir, id)[0].dados), [false, false]);
  const umSem = montar();
  assert.doesNotMatch(passou(encerrar(umSem.dir, 'GM-1 10', umSem.gh)), /versão/);
  const com = montar();
  assert.match(passou(encerrar(com.dir, 'GM-1,GM-2 10 2.8.5', com.gh)), /Lote do PR #10, versão 2\.8\.5/);
  assert.deepEqual(['GM-1', 'GM-2'].map((id) => encerradas(com.dir, id)[0].dados.versao), ['2.8.5', '2.8.5']);
  const um = montar();
  assert.match(passou(encerrar(um.dir, 'GM-1 10 2.8.5', um.gh)), /PR #10, versão 2\.8\.5/);
});

test('encerrar-raiz-nao-e-o-cwd: o hook rodado numa subpasta ou numa worktree sem .harness lê os planos, o diário e a base da RAIZ do repositório: com a base reescrita, só arquivo comum a outro plano ⇒ pr_sem_a_entrega e nada gravado; com arquivo só dela ⇒ grava', () => {
  const sub = (dir) => { const d = join(dir, 'docs', 'x'); mkdirSync(d, { recursive: true }); return d; };
  const worktree = (dir) => { const wt = join(tmp('enc-wt-'), 'w'); g(dir, 'worktree', 'add', '-q', '-b', `wt/${Date.now()}`, wt, 'main~1'); rmSync(join(wt, '.harness'), { recursive: true, force: true }); return wt; };
  const cenas = (daPr) => {
    const dir = repo();
    entregaCom(dir, 'GM-1', ['src/a.ts', 'src/comum.ts']);
    entregaCom(dir, 'GM-9', ['src/comum.ts']);
    cena(dir);
    return { dir, gh: ghDaPr(10, perderAPr(dir, { pr: daPr })) };
  };
  // a base da entrega (config de origin/HEAD) é lida da raiz: PR mesclada na `release`, base `release`
  const cenaDaBase = (cwdDe, nome) => {
    const dir = repo({ fluxo: { mapeamento: { FL1: 'docs/cards' } }, entrega: { base: 'release' } });
    g(dir, 'push', '-q', 'origin', 'main');
    entrega(dir, 'PBI-1', 3);
    cena(dir);
    g(dir, 'push', '-q', 'origin', 'main');
    g(dir, 'checkout', '-q', '-b', 'release');
    const naRelease = gravar(dir, arquivosDe('PBI-1', 1), 'na release');
    g(dir, 'push', '-q', 'origin', 'release');
    g(dir, 'checkout', '-q', 'main');
    const pr = { oid: naRelease, caminhos: arquivosDe('PBI-1', 1), commits: 1 };
    passou(encerrar(cwdDe(dir), 'PBI-1 10', ghFalso({ 10: prJson(10, pr, { base: 'release' }) })));
    assert.equal(encerradas(dir, 'PBI-1').length, 1, `${nome}: a base da entrega vem da raiz`);
  };
  const cenaDelaSo = (cwdDe, nome) => {
    const { dir, gh } = cenas({ 'src/comum.ts': 'c\n', 'src/a.ts': 'a\n' });
    passou(encerrar(cwdDe(dir), 'GM-1 10', gh));
    assert.equal(encerradas(dir, 'GM-1').length, 1, `${nome}: com arquivo só dela grava`);
  };
  const cenaSoComum = (cwdDe, nome) => {
    const { dir, gh } = cenas({ 'src/comum.ts': 'c\n' });
    const antes = todos(dir);
    bloqueou(encerrar(cwdDe(dir), 'GM-1 10', gh), /pr_sem_a_entrega/);
    assert.deepEqual(todos(dir), antes, `${nome}: só arquivo comum, nada gravado`);
  };
  // 1º o cwd que é a raiz (as 3 cenas), depois a subpasta e a worktree sem .harness; em cada cwd, as que gravam antes da recusa
  for (const [nome, cwdDe] of [['raiz', (d) => d], ['subpasta', sub], ['worktree sem .harness', worktree]]) {
    cenaDaBase(cwdDe, nome);
    cenaDelaSo(cwdDe, nome);
    cenaSoComum(cwdDe, nome);
  }
});

test('encerrar-base-da-raiz-nao-da-worktree: sem `entrega.base` em origin/HEAD a base vem do HEAD da RAIZ, não do HEAD da worktree onde o hook roda; `diff.relative` e subpasta não mudam os caminhos da prova', () => {
  const sub = (dir) => { const d = join(dir, 'docs', 'x'); mkdirSync(d, { recursive: true }); return d; };
  const cfgRelease = JSON.stringify({ fluxo: { mapeamento: { FL1: 'docs/cards' } }, entrega: { base: 'release' } });
  const comRelease = () => {
    const dir = repo();
    entrega(dir, 'PBI-1', 3);
    cena(dir);
    g(dir, 'push', '-q', 'origin', 'main');
    g(dir, 'checkout', '-q', '-b', 'release');
    const oid = gravar(dir, arquivosDe('PBI-1', 1), 'na release');
    g(dir, 'push', '-q', 'origin', 'release');
    g(dir, 'checkout', '-q', 'main');
    const gh = ghFalso({ 10: prJson(10, { oid, caminhos: arquivosDe('PBI-1', 1), commits: 1 }, { base: 'release' }) });
    const wt = join(tmp('enc-wt-'), 'w');
    g(dir, 'worktree', 'add', '-q', '-b', `wt/s${Date.now()}`, wt, 'main');
    return { dir, gh, wt };
  };
  { // S2: a raiz declara `release` no HEAD, a worktree não ⇒ a base é `release` e a PR da release grava
    const { dir, gh, wt } = comRelease();
    writeFileSync(join(dir, 'harness.config.json'), cfgRelease);
    g(dir, 'commit', '-q', '-am', 'base na raiz');
    passou(encerrar(wt, 'PBI-1 10', gh));
    assert.equal(encerradas(dir, 'PBI-1').length, 1, 'a raiz declara a base: a worktree usa a da raiz');
  }
  { // S1: a worktree declara `release` no HEAD dela, a raiz não ⇒ a base é `main` e a PR da release recusa
    const { dir, gh, wt } = comRelease();
    writeFileSync(join(wt, 'harness.config.json'), cfgRelease);
    g(wt, 'commit', '-q', '-am', 'base da worktree');
    const antes = todos(dir);
    bloqueou(encerrar(dir, 'PBI-1 10', gh), /pr_base_diferente/);
    bloqueou(encerrar(wt, 'PBI-1 10', gh), /pr_base_diferente/);
    assert.deepEqual(todos(dir), antes, 'a base da worktree não vale: nada gravado');
  }
  { // S3: `diff.relative` no config e hook numa subpasta, base reescrita ⇒ a prova lê os caminhos da raiz e grava
    const dir = repo();
    entregaCom(dir, 'GM-1', ['src/a.ts']);
    cena(dir);
    g(dir, 'config', 'diff.relative', 'true');
    passou(encerrar(sub(dir), 'GM-1 10', ghDaPr(10, perderAPr(dir, { pr: { 'src/a.ts': 'a\n' } }))));
    assert.equal(encerradas(dir, 'GM-1').length, 1, 'diff.relative não muda os caminhos da prova');
  }
});

test('encerrar-autor-da-raiz: com user.email próprio da worktree (extensions.worktreeConfig) o autor do evento é o e-mail da raiz, não o da pasta onde o hook roda', () => {
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/a.ts']);
  cena(dir);
  const pr = squash(dir, ['src/a.ts']);
  const wt = join(tmp('enc-wt-'), 'w');
  g(dir, 'worktree', 'add', '-q', '-b', `wt/a${Date.now()}`, wt, 'main');
  g(dir, 'config', 'extensions.worktreeConfig', 'true');
  g(wt, 'config', '--worktree', 'user.email', 'wt@teste.local');
  passou(encerrar(wt, 'GM-1 10', ghFalso({ 10: prJson(10, pr) })));
  assert.equal(encerradas(dir, 'GM-1')[0].autor, 'dono@teste.local');
});

test('encerrar-diario-da-sessao-do-dono: o lote com entrega com eventos na MESMA sessão do hook encerra: o evento simulado leva o seq seguinte ao da própria sessão, não ao de outra', () => {
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/a.ts']);
  entregaCom(dir, 'GM-2', ['src/b.ts']);
  cena(dir);
  // a sessão do hook é a do stdin (`S-dono`): os eventos dela têm seq 1 e 2, e a outra sessão só o seq 1
  semear(dir, 'GM-1', 'task.iniciada', { task: 'T1', papel: 'implementador' }, 'S-dono');
  semear(dir, 'GM-1', 'task.concluida', { task: 'T1' }, 'S-dono');
  semear(dir, 'GM-1', 'task.iniciada', { task: 'T1', papel: 'revisor' }, 'outra-sessao');
  passou(encerrar(dir, 'GM-1,GM-2 10', ghFalso({ 10: prJson(10, squash(dir, ['src/a.ts', 'src/b.ts'])) })));
  assert.deepEqual(['GM-1', 'GM-2'].map((id) => encerradas(dir, id).length), [1, 1]);
});

test('encerrar-raso-com-o-commit-na-base: clone --depth 1 com o commit do merge na ponta da base ⇒ grava (o clone raso só recusa quando o commit não é ancestral da base ou não está no clone)', () => {
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/a.ts']);
  cena(dir);
  const pr = squash(dir, ['src/a.ts']);
  const raso = cloneRasoDe(dir);
  assert.equal(g(raso, 'rev-parse', '--is-shallow-repository'), 'true');
  passou(encerrar(raso, 'GM-1 10', ghFalso({ 10: prJson(10, pr) })));
  assert.equal(encerradas(raso, 'GM-1').length, 1);
});

test('encerrar-plano-link-para-dentro-de-arquivo: o plano.json da entrega que é link para dentro de um arquivo (leitura dá ENOTDIR) ⇒ plano_invalido com o texto do link que não se lê, nunca "não leu o plano.json"; o plano de verdade grava', () => {
  const dir = repo();
  const d = entregaCom(dir, 'GM-1', ['src/a.ts']);
  const pr = squash(dir, ['src/a.ts']);
  const gh = ghFalso({ 10: prJson(10, pr) });
  const plano = join(d, 'plano.json');
  const texto = readFileSync(plano, 'utf8');
  rmSync(plano);
  symlinkSync(join(dir, 'README.md', 'x'), plano);
  const antes = readdirSync(d);
  const razao = bloqueou(encerrar(dir, 'GM-1 10', gh), /plano_invalido/);
  assert.match(razao, /o plano\.json é um link simbólico que não se lê/);
  assert.doesNotMatch(razao, /ENOTDIR/);
  assert.deepEqual(readdirSync(d), antes, 'nada gravado');
  rmSync(plano);
  writeFileSync(plano, texto);
  passou(encerrar(dir, 'GM-1 10', gh));
  assert.equal(encerradas(dir, 'GM-1').length, 1);
});

test('encerrar-lote-com-pulada-marca-o-comum: GM-1 já encerrada por este PR e pulada, lote GM-1,GM-2 com só o arquivo que os dois citam ⇒ a resposta marca o arquivo comum (a pulada conta como outra entrega do lote)', () => {
  const dir = repo();
  entregaCom(dir, 'GM-1', ['src/comum.ts']);
  entregaCom(dir, 'GM-2', ['src/b.ts', 'src/comum.ts']);
  cena(dir);
  const gh = ghFalso({ 10: prJson(10, squash(dir, ['src/comum.ts'])) });
  passou(encerrar(dir, 'GM-1 10', gh));
  const msg = passou(encerrar(dir, 'GM-1,GM-2 10', gh));
  assert.match(msg, /GM-2: src\/comum\.ts \(arquivo comum a outra entrega do lote\)/, msg);
  assert.equal(encerradas(dir, 'GM-1').length, 1, 'a pulada não ganha 2º evento');
  assert.equal(encerradas(dir, 'GM-2').length, 1);
});

// ───────────── prazo do hook (10 s) ─────────────

test('prova-dentro-do-prazo-do-hook: o orçamento das chamadas externas, somado, cabe com folga no timeout de 10 s do hook', () => {
  const achados = [];
  const varrer = (o) => { if (Array.isArray(o)) o.forEach(varrer); else if (o !== null && typeof o === 'object') { if (typeof o.command === 'string' && o.command.includes('comando-dono.mjs')) achados.push(o.timeout); Object.values(o).forEach(varrer); } };
  varrer(JSON.parse(readFileSync(HOOKS_JSON, 'utf8')));
  assert.ok(achados.length >= 1 && achados.every((t) => t === 10), `hooks.json: comando-dono com timeout 10: ${achados}`);
  assert.ok(LIMITES_DA_PROVA.total_ms + 3000 <= 10_000, 'orçamento total + 3 s de folga (carga do loop.mjs, diários, gravação) ≤ 10 s');
  assert.ok(LIMITES_DA_PROVA.gh_ms < LIMITES_DA_PROVA.total_ms && LIMITES_DA_PROVA.git_ms < LIMITES_DA_PROVA.total_ms);
});

test('prova-gh-travado: o gh que não responde (lote de 20) é cortado no limite, recusa pr_nao_conferido e nada é gravado, bem antes dos 10 s do hook', () => {
  const { dir, ids } = cenaDoLote(20, 'GT');
  const antes = todos(dir);
  const gh = ghFalso({ 10: {} }, { dorme: true });
  const r = encerrar(dir, `${ids.join(',')} 10`, gh, { prazoPadrao: true });
  bloqueou(r, /pr_nao_conferido.*expirou/);
  assert.ok(r.ms < 6500, `o hook inteiro levou ${Math.round(r.ms)} ms`);
  console.log(`gh travado (lote de 20): ${Math.round(r.ms)} ms até a recusa`);
  assert.deepEqual(todos(dir), antes);
  assert.equal(gh.chamadas().length, 1, 'uma só chamada travada, não 20');
});

test('prova-git-travado: o git que não responde em cat-file, merge-base ou diff é cortado no limite, recusa pr_nao_conferido, nada gravado', () => {
  const { dir, ids, gh } = cenaDoLote(20, 'GG');
  const antes = todos(dir);
  const r = encerrar(dir, `${ids.join(',')} 10`, gh, { pathExtra: [gitTravado()], prazoPadrao: true });
  bloqueou(r, /pr_nao_conferido.*git.*expirou/);
  assert.ok(r.ms < 6500, `o hook inteiro levou ${Math.round(r.ms)} ms`);
  console.log(`git travado (lote de 20): ${Math.round(r.ms)} ms até a recusa`);
  assert.deepEqual(todos(dir), antes);
  assert.equal(gh.chamadas().length, 1);
});

test('prova-orcamento-total: com o orçamento curto, gh lento e git lento (cada um dentro do seu limite) a soma estoura e recusa, sem esperar cada limite inteiro', async () => {
  const { dir, ids, pr } = cenaDoLote(3, 'OR');
  const antes = todos(dir);
  const t0 = Date.now();
  const ghProva = (_n, _cwd, timeoutMs) => { const fim = Date.now() + 700; while (Date.now() < fim) { /* gh lento, mas dentro do limite */ } return { status: 0, stdout: JSON.stringify(prJson(10, pr)), timeoutMs }; };
  const vistos = [];
  const git = (args, cwd, timeoutMs) => { vistos.push(timeoutMs); const fim = Date.now() + 900; while (Date.now() < fim) { /* git lento */ } return { status: 0, stdout: '', stderr: '' }; };
  const r = await encerrarEntrega(dir, `${ids.join(',')} 10`, 'S-dono', { ghProva, git, orcamentoMs: 1500 });
  assert.equal(r.ok, false);
  assert.equal(r.erro, 'pr_nao_conferido');
  assert.match(r.mensagem, /orçamento/);
  assert.ok(Date.now() - t0 < 3500, `levou ${Date.now() - t0} ms`);
  assert.ok(vistos.every((t) => t <= LIMITES_DA_PROVA.git_ms), `cada git recebe no máximo ${LIMITES_DA_PROVA.git_ms} ms`);
  assert.ok(vistos.length >= 1 && vistos[0] <= 1500 - 700, `o git recebe só o que resta do orçamento: ${vistos}`);
  assert.deepEqual(todos(dir), antes);
});

test('lote-de-20-medido: 20 entregas e 1 PR ⇒ 20 eventos, 1 consulta ao gh, e o hook inteiro bem abaixo do prazo', () => {
  const { dir, ids, gh } = cenaDoLote(20, 'LV');
  const r = encerrar(dir, `${ids.join(',')} 10`, gh, { prazoPadrao: true });
  const msg = passou(r);
  for (const id of ids) assert.match(msg, new RegExp(`${id}\\b`));
  assert.equal(gh.chamadas().length, 1);
  assert.deepEqual(ids.map((id) => encerradas(dir, id).length), Array(20).fill(1));
  assert.ok(r.ms < 6500, `o lote de 20 levou ${Math.round(r.ms)} ms`);
  console.log(`lote de 20: ${Math.round(r.ms)} ms (hook inteiro, gh falso instantâneo, git real)`);
});

// ───────────── texto da skill ─────────────

test('skill-encerrar-diz-as-2-formas: a SKILL.md traz o acerto e o lote, o uso novo e mantém a linha do painel com --entrega <entrega>', () => {
  const t = readFileSync(SKILL, 'utf8');
  assert.ok(t.includes('/gabarito-mestre:encerrar <entrega>[,<entrega>…] <PR>'), 'o uso do lote');
  assert.match(t, /sem diário/i); assert.match(t, /plano\.json/); assert.match(t, /de 2 a 20/);
  assert.match(t, /tudo ou nada/i);
  assert.ok(t.includes('painel.mjs" estado --entrega <entrega>'), 'a linha do painel que o texto.test.sh confere');
  assert.ok(t.includes('/gabarito-mestre:encerrar <entrega> <PR> [<versão>]'), 'o uso de hoje segue');
  // GM-36 T9 r2: a skill diz só o que o comando faz (o aviso de arquivo comum é do lote), o limite da prova pelo conteúdo e o comando do clone raso
  assert.ok(t.includes('comum a outra entrega do mesmo lote'), 'o aviso de arquivo comum é do lote');
  assert.ok(t.includes('não se ainda está'), 'o limite: o conteúdo entrou, não se ainda está');
  assert.ok(t.includes('git fetch --unshallow'), 'o comando do clone raso');
  assert.ok(t.includes('antes de qualquer prova pelo conteúdo'), 'o clone raso é recusado antes da prova pelo conteúdo');
  assert.ok(t.includes('git fetch origin <base>:refs/remotes/origin/<base>'), 'base de outro ramo num clone raso: o comando que traz a base');
});
