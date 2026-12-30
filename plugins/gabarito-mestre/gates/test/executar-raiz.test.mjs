/**
 * GM-38 T1 (REQ-ENT-3): o `executar` confere o plano, o código e a raiz antes do deploy. Um teste por linha da tabela "Cenas da T1" do plano da GM-38 (o número no nome),
 * pelo script real, com git real em repositório descartável e um deploy de mentira que grava um arquivo-prova. Em toda recusa: o arquivo-prova não existe, o diário fica igual
 * (byte a byte) e o lock não fica. O comando que a mensagem manda rodar é tirado dela e rodado num shell, na raiz, até a repetição rodar.
 *
 * MUTAÇÕES: gates/test/mutacoes/gm38-t1.json.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';
import { executarEntrega } from '../scripts/entrega.mjs';
import { fecharPendenciasNoDiario } from './_adaptador-helpers.mjs';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(GATES, 'scripts', 'entrega.mjs');
const LOOP = join(GATES, 'scripts', 'loop.mjs');
const ID = 'GM-20';
const OUTRA = 'GM-21';
const SEM_PERMISSAO = process.getuid?.() === 0 ? 'root lê tudo' : false;

const GIT_REAL = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
const IDENTIDADE = { GIT_AUTHOR_NAME: 'F', GIT_AUTHOR_EMAIL: 'f@example.invalid', GIT_COMMITTER_NAME: 'F', GIT_COMMITTER_EMAIL: 'f@example.invalid', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const envLimpo = (extra = {}) => {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (/^GIT_/.test(k) || k.startsWith('GABARITO_VAGA') || k === 'CLAUDE_PROJECT_DIR') delete e[k];
  return { ...e, ...IDENTIDADE, ...extra };
};
const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: envLimpo() }).trim();
/** Data de commit: `n` dias depois de 2026-12-01 (o maior é o mais novo). */
const dia = (n) => new Date(Date.parse('2026-12-01T10:00:00Z') + n * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z');
function commitar(dir, arquivos, msg, n = 5) {
  for (const [rel, texto] of Object.entries(arquivos)) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), texto); }
  g(dir, 'add', '--', ...Object.keys(arquivos));
  execFileSync('git', ['-C', dir, 'commit', '-q', '-m', msg], { stdio: ['ignore', 'pipe', 'pipe'], env: envLimpo({ GIT_AUTHOR_DATE: dia(n), GIT_COMMITTER_DATE: dia(n) }) });
}
const pasta = (dir, id = ID) => join(dir, '.harness', 'entregas', id);
const PLANO = `.harness/entregas/${ID}/plano.json`;
const REGISTRO = `.harness/entregas/${ID}/registro.md`;
const planoTxt = (tasks, titulo = 'Task') => `${JSON.stringify({ entrega: ID, tasks: tasks.map((id) => ({ id, titulo: `${titulo} ${id}`, deps: [], arquivos: [`src/${id}.txt`] })) }, null, 2)}\n`;

/** Repositório principal na base (com `origin`), num caminho com espaço; o deploy grava `marcas/deploy`. */
function mundo({ base = 'main', semBase = false, idPadrao } = {}) {
  const topo = realpathSync(mkdtempSync(join(tmpdir(), 'executar raiz ')));
  const raiz = join(topo, 'principal');
  const marcas = join(topo, 'marcas');
  mkdirSync(raiz); mkdirSync(marcas);
  g(raiz, 'init', '-q', '-b', base);
  const arquivos = { 'README.md': 'x\n' };
  for (const n of ['deploy', 'smoke', 'rollback']) arquivos[`fake/${n}.sh`] = `touch '${marcas}/${n}'\n`;
  const cmd = (n) => ({ argv: ['bash', join(raiz, 'fake', `${n}.sh`)], timeout_s: 20 });
  const entrega = { politica: 'continua', autonomia: true, ...(semBase ? {} : { base }), comandos: { deploy: cmd('deploy'), smoke: cmd('smoke'), rollback: cmd('rollback') } };
  arquivos['harness.config.json'] = JSON.stringify({ entrega, ...(idPadrao !== undefined ? { fluxo: { idPadrao } } : {}) });
  commitar(raiz, arquivos, 'inicio', 0);
  const bare = join(topo, 'origin.git');
  mkdirSync(bare);
  g(bare, 'init', '-q', '--bare', '-b', base);
  g(raiz, 'remote', 'add', 'origin', bare); g(raiz, 'push', '-q', 'origin', base); g(raiz, 'remote', 'set-head', 'origin', base);
  return { topo, raiz, marcas, base };
}
/** Checkout secundário novo, em `enabler/<id>-<sufixo>`, a partir do HEAD da raiz. */
function secundario(m, sufixo = 'b', id = ID) {
  const dir = join(m.topo, `sec ${id} ${sufixo}`);
  g(m.raiz, 'worktree', 'add', '-q', '-b', `enabler/${id}-${sufixo}`, dir);
  return realpathSync(dir);
}
/** O que a entrega commita no checkout dela: plano, registro e código. */
const daEntrega = (tasks = ['T1']) => ({ [PLANO]: planoTxt(tasks), [REGISTRO]: 'registro de fixture\n', 'src/T1.txt': 'codigo da entrega\n' });
const juntar = (m, branch) => g(m.raiz, 'merge', '-q', '--no-ff', '--no-edit', branch);

const ev = (m, tipo, dados) => { const r = diario.append(pasta(m.raiz), 'loop', { ts: new Date().toISOString(), autor: 't', sessao: 'loop', agente: 'orquestrador', tipo, dados }); assert.ok(r.ok && r.gravado === 'evento', `${tipo}: ${JSON.stringify(r)}`); };
/** Diário na raiz com as `tasks` integradas; `fechar`: pendências fechadas sob esse plano e homologação verde (a decisão vira `subir`). */
function diarioDe(m, tasks = ['T1'], { fechar = true, homolog = true } = {}) {
  for (const task of tasks) {
    ev(m, 'task.iniciada', { task, papel: 'implementador' });
    ev(m, 'task.concluida', { task, sha: 'a'.repeat(40) });
    ev(m, 'review.veredito', { task, veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 });
    ev(m, 'task.integrada', { task, sha: 'b'.repeat(40) });
  }
  if (fechar) fecharPendenciasNoDiario(pasta(m.raiz), JSON.parse(planoTxt(tasks)));
  if (homolog) ev(m, 'ci.resultado', { verde: true, alvo: 'homolog' });
}
/** A cena comum: a entrega num secundário, mesclada na base, e o diário pronto. */
function mesclada(opcoes) {
  const m = mundo(opcoes);
  const b = secundario(m);
  commitar(b, daEntrega(), 'entrega');
  juntar(m, `enabler/${ID}-b`);
  diarioDe(m);
  return { m, b };
}
/** A entrega num secundário e a raiz na base com plano e registro iguais, copiados à mão (sem o código). */
function semMerge(opcoes) {
  const m = mundo(opcoes);
  const b = secundario(m);
  commitar(b, daEntrega(), 'entrega');
  commitar(m.raiz, { [PLANO]: planoTxt(['T1']), [REGISTRO]: 'registro de fixture\n' }, 'plano e registro copiados');
  diarioDe(m);
  return { m, b };
}

function cli(cmd, cwd, { env = {}, extra = [] } = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, cmd, '--entrega', ID, ...extra], { cwd, encoding: 'utf8', timeout: 60_000, env: envLimpo(env) });
  const linhas = r.stdout.split('\n').filter(Boolean);
  assert.equal(linhas.length, 1, `uma linha JSON esperada: ${JSON.stringify(r.stdout)} (stderr ${r.stderr})`);
  return { rc: r.status, ...JSON.parse(linhas[0]) };
}
const deployRodou = (m) => existsSync(join(m.marcas, 'deploy'));
const bytesDoDiario = (m) => readdirSync(pasta(m.raiz)).filter((n) => n.startsWith('events.') || n === 'entrega.ancora').sort().map((n) => `${n}\n${readFileSync(join(pasta(m.raiz), n), 'utf8')}`).join('');
/** Recusa `erro` sem efeito nenhum; devolve a saída. */
function recusa(m, erro, { cwd = m.raiz, env } = {}) {
  const antes = bytesDoDiario(m);
  const r = cli('executar', cwd, { env });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.erro, erro, JSON.stringify(r));
  assert.equal(r.rc, 1);
  semEfeito(m, antes);
  return r;
}
function semEfeito(m, antes) {
  assert.equal(deployRodou(m), false, 'o deploy não rodou');
  assert.equal(bytesDoDiario(m), antes, 'o diário não ganhou evento');
  assert.equal(existsSync(join(pasta(m.raiz), 'entrega.lock')), false, 'nenhum lock ficou');
}
/** Roda até o fim; sem `aviso_plano` nem `aviso_raiz`, com os campos de antes desta task. */
function roda(m, { cwd = m.raiz, env, avisoPlano } = {}) {
  const r = cli('executar', cwd, { env });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.rc, 0);
  assert.equal(deployRodou(m), true, 'o deploy rodou');
  assert.equal(diario.ler(pasta(m.raiz)).at(-1).tipo, 'entrega.fim');
  if (avisoPlano === undefined) assert.equal('aviso_plano' in r, false, JSON.stringify(r)); else assert.match(r.aviso_plano, avisoPlano);
  assert.equal('aviso_raiz' in r, false, JSON.stringify(r));
  assert.deepEqual(r.etapas.map((e) => [e.etapa, e.ok]), [['deploy', true], ['smoke', true]]);
  assert.equal(r.decisao.tipo, 'subir');
  return r;
}
const CORTE = '; se a entrega já entrou por squash';
const saidaDoMerge = (msg) => { assert.ok(msg.includes(CORTE), msg); return msg.slice(0, msg.indexOf(CORTE)); };
const saidaDeRemover = (msg) => { assert.ok(msg.includes(CORTE), msg); return msg.slice(msg.indexOf(CORTE)); };
const comandosDe = (texto) => [...texto.matchAll(/`((?:git|loop\.mjs) [^`]+)`/g)].map((x) => x[1]);
/** Roda no shell, na raiz e na ordem, os comandos que o trecho da mensagem manda; devolve a lista. */
function obedecer(m, texto) {
  const cmds = comandosDe(texto);
  assert.ok(cmds.length > 0, `a mensagem manda rodar algo: ${texto}`);
  for (const c of cmds) {
    const linha = c.startsWith('loop.mjs ') ? `"${process.execPath}" "${LOOP}" ${c.slice('loop.mjs '.length)}` : c;
    const r = spawnSync('sh', ['-c', linha], { cwd: m.raiz, encoding: 'utf8', env: envLimpo({ GIT_MERGE_AUTOEDIT: 'no' }) });
    assert.equal(r.status, 0, `${c}: ${r.stdout}${r.stderr}`);
  }
  return cmds;
}
/** `git` de mentira na frente do PATH: `corpo` é o `case` por argumento (`$n` = quantas vezes o argumento já veio, contando esta); `usos(s)` conta as vezes que o braço agiu. */
function gitFalso(arg, corpo) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'executar-git-')));
  writeFileSync(join(dir, 'git'), `#!/bin/sh\nfor a in "$@"; do if [ "$a" = "${arg}" ]; then\necho x >> "${dir}/vezes"\nn=$(wc -l < "${dir}/vezes")\n${corpo}\nfi; done\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  return { env: { PATH: `${dir}:${process.env.PATH}` }, usos: () => (existsSync(join(dir, 'vezes')) ? readFileSync(join(dir, 'vezes'), 'utf8').trim().split('\n').length : 0) };
}

// ───────────── a tabela ─────────────

/** Os campos da saída da 2.9.1 quando o deploy sobe (mais o `rc`, que o teste soma). */
const CAMPOS_DE_ANTES = ['bloqueia', 'decisao', 'etapas', 'ok', 'proxima', 'rc', 'relatorio', 'resultado', 'sha', 'systemMessage'];

test('cena-1: raiz na branch da entrega ⇒ roda, com a saída de antes', () => {
  const m = mundo();
  g(m.raiz, 'switch', '-q', '-c', `enabler/${ID}-a`);
  commitar(m.raiz, daEntrega(), 'entrega');
  diarioDe(m);
  const r = roda(m);
  assert.deepEqual(Object.keys(r).sort(), CAMPOS_DE_ANTES);
});

test('cena-1-com-outro-checkout: o principal carrega a entrega e um 2º checkout dela, fora da raiz, também ⇒ roda: a entrega está no principal', () => {
  const m = mundo();
  const c = secundario(m, 'exp');
  commitar(c, { 'src/exp.txt': 'x\n' }, 'experimento');
  g(m.raiz, 'switch', '-q', '-c', `enabler/${ID}-a`);
  commitar(m.raiz, daEntrega(), 'entrega');
  diarioDe(m);
  roda(m);
});

test('cena-2: raiz na base, merge feito, sem checkout da entrega ⇒ roda', () => {
  const { m, b } = mesclada();
  g(m.raiz, 'worktree', 'remove', b);
  roda(m);
});

test('cena-3: raiz na base, merge feito, 1 secundário com o plano igual ⇒ roda, da raiz e de dentro do secundário', () => {
  for (const deB of [false, true]) {
    const { m, b } = mesclada();
    roda(m, { cwd: deB ? b : m.raiz });
  }
});

test('cena-4 (issue-deploy-plano-velho, receita A): pendência fechada sob o plano velho e task nova commitada no checkout ⇒ plano_divergente; feito o merge que a mensagem manda, o executar recusa como o decidir', () => {
  const { m, b } = mesclada();
  commitar(b, { [PLANO]: planoTxt(['T1', 'TB2']) }, 'task nova', 9);
  assert.equal(cli('decidir', b).erro, 'entrega_incompleta', 'o decidir vê a task nova');
  const r = recusa(m, 'plano_divergente');
  assert.ok(r.mensagem.includes(b), r.mensagem);
  assert.match(r.mensagem, /Nada foi rodado nem gravado/);
  assert.deepEqual(obedecer(m, saidaDoMerge(r.mensagem)), [`git merge enabler/${ID}-b`]);
  recusa(m, 'entrega_incompleta');
});

test('cena-4-mesmo-tamanho: plano divergente com o mesmo número de bytes ⇒ plano_divergente: compara o conteúdo, não o tamanho', () => {
  const { m, b } = mesclada();
  const [velho, novo] = [planoTxt(['T1']), planoTxt(['T1'], 'Tusk')];
  assert.equal(velho.length, novo.length);
  commitar(b, { [PLANO]: novo }, 'troca de 1 letra', 9);
  recusa(m, 'plano_divergente');
});

test('cena-4-remover: o checkout com o plano mais novo que não será mesclado: removido como a mensagem manda, a repetição roda', () => {
  const { m, b } = mesclada();
  commitar(b, { [PLANO]: planoTxt(['T1', 'TB2']) }, 'experimento', 9);
  assert.deepEqual(obedecer(m, saidaDeRemover(recusa(m, 'plano_divergente').mensagem)), [`git worktree remove '${b}'`]);
  roda(m);
});

test('cena-5 (receita A2): a mesma, com a pendência aberta ⇒ os dois recusam como antes', () => {
  const m = mundo();
  const b = secundario(m);
  commitar(b, daEntrega(), 'entrega');
  juntar(m, `enabler/${ID}-b`);
  diarioDe(m, ['T1'], { fechar: false });
  commitar(b, { [PLANO]: planoTxt(['T1', 'TB2']) }, 'task nova', 9);
  assert.equal(cli('decidir', b).erro, 'entrega_incompleta');
  recusa(m, 'entrega_incompleta');
});

test('cena-6 (receita B): plano só no secundário ⇒ plano_ausente, como antes', () => {
  const m = mundo();
  const b = secundario(m);
  commitar(b, daEntrega(), 'entrega');
  diarioDe(m);
  assert.ok(recusa(m, 'plano_ausente').mensagem.includes(b));
});

test('cena-7: a raiz com o plano MAIS NOVO e o secundário atrasado, contido ⇒ roda, sem aviso', () => {
  const { m } = mesclada();
  commitar(m.raiz, { [PLANO]: planoTxt(['T1'], 'Título novo') }, 'plano mais novo', 9);
  roda(m);
});

test('cena-8: a raiz na branch de outra entrega, que não contém esta ⇒ raiz_em_outra_entrega (R antes de C): manda ir à base e nunca fazer merge ali; na base, a repetição roda', () => {
  const m = mundo();
  g(m.raiz, 'branch', `feat/${OUTRA}-x`);
  const b = secundario(m);
  commitar(b, daEntrega(), 'entrega');
  juntar(m, `enabler/${ID}-b`);
  g(m.raiz, 'switch', '-q', `feat/${OUTRA}-x`);
  commitar(m.raiz, { [PLANO]: planoTxt(['T1']), [REGISTRO]: 'registro de fixture\n', 'src/outra.txt': 'pela metade\n' }, 'outra');
  diarioDe(m);
  const r = recusa(m, 'raiz_em_outra_entrega');
  assert.ok(r.mensagem.includes(`feat/${OUTRA}-x`), r.mensagem);
  assert.ok(r.mensagem.includes(`da entrega ${OUTRA}`), r.mensagem);
  assert.doesNotMatch(r.mensagem, /git merge/);
  assert.deepEqual(obedecer(m, r.mensagem), ['git switch main']);
  roda(m);
});

test('cena-9: a raiz em HEAD solto na ponta da base, com o merge ⇒ roda', () => {
  const { m } = mesclada();
  g(m.raiz, 'switch', '-q', '--detach');
  roda(m);
});

test('cena-10 (issue-deploy-sem-o-codigo): a raiz em HEAD solto de outro commit ⇒ entrega_fora_da_raiz; a saída vai à base antes do merge, e a repetição roda', () => {
  const { m, b } = semMerge();
  g(m.raiz, 'switch', '-q', '--detach');
  const r = recusa(m, 'entrega_fora_da_raiz');
  assert.ok(r.mensagem.includes(b), r.mensagem);
  assert.match(r.mensagem, /em HEAD solto/);
  assert.deepEqual(obedecer(m, saidaDoMerge(r.mensagem)), ['git switch main', `git merge enabler/${ID}-b`]);
  assert.equal(g(m.raiz, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'o merge entrou na base');
  roda(m);
});

test('cena-10-branch-sem-id: a raiz em branch sem id, sem o código ⇒ entrega_fora_da_raiz, também mandando ir à base antes', () => {
  const { m } = semMerge();
  g(m.raiz, 'switch', '-q', '-c', 'ajuste');
  const r = recusa(m, 'entrega_fora_da_raiz');
  assert.match(r.mensagem, /na branch ajuste/);
  assert.deepEqual(comandosDe(saidaDoMerge(r.mensagem)), ['git switch main', `git merge enabler/${ID}-b`]);
});

test('cena-11 (issue-deploy-sem-o-codigo): a raiz na base sem o merge ⇒ entrega_fora_da_raiz com as 2 saídas; feito o merge, roda', () => {
  const { m, b } = semMerge();
  recusa(m, 'entrega_fora_da_raiz', { cwd: b });
  const r = recusa(m, 'entrega_fora_da_raiz');
  assert.match(r.mensagem, /na branch main/);
  assert.ok(r.mensagem.includes(`em ${m.raiz}, se falta o merge`), `diz onde rodar: ${r.mensagem}`);
  assert.match(r.mensagem, /Nada foi rodado nem gravado/);
  assert.deepEqual(comandosDe(saidaDeRemover(r.mensagem)), [`git worktree remove '${b}'`]);
  assert.deepEqual(obedecer(m, saidaDoMerge(r.mensagem)), [`git merge enabler/${ID}-b`], 'na base não manda ir à base');
  assert.equal(readFileSync(join(m.raiz, 'src', 'T1.txt'), 'utf8'), 'codigo da entrega\n');
  roda(m);
});

test('cena-11-tag-com-o-nome-da-branch: uma tag homônima, contida na raiz, não responde pela branch ⇒ entrega_fora_da_raiz', () => {
  const { m } = semMerge();
  g(m.raiz, 'tag', `enabler/${ID}-b`, 'main');
  recusa(m, 'entrega_fora_da_raiz');
});

test('cena-3-git-dir-no-ambiente: GIT_DIR de outro repositório no ambiente não muda a resposta ⇒ roda', () => {
  const { m } = mesclada();
  roda(m, { env: { GIT_DIR: join(m.topo, 'origin.git') } });
});

test('cena-3-git-dir-do-checkout: GIT_DIR do checkout da entrega no ambiente não faz a branch dele passar pela da raiz ⇒ roda', () => {
  const { m, b } = mesclada();
  roda(m, { env: { GIT_DIR: g(b, 'rev-parse', '--absolute-git-dir') } });
});

test('cena-11-nome-com-aspas:branch com caractere do shell ⇒ o comando da mensagem roda como está', () => {
  const m = mundo();
  const dir = join(m.topo, "sec d'agua $HOME");
  const branch = `enabler/${ID}-d'agua$(x)`;
  g(m.raiz, 'worktree', 'add', '-q', '-b', branch, dir);
  commitar(dir, daEntrega(), 'entrega');
  commitar(m.raiz, { [PLANO]: planoTxt(['T1']), [REGISTRO]: 'registro de fixture\n' }, 'copiados');
  diarioDe(m);
  const { mensagem } = recusa(m, 'entrega_fora_da_raiz');
  obedecer(m, saidaDoMerge(mensagem));
  obedecer(m, saidaDeRemover(mensagem));
  assert.equal(existsSync(dir), false);
  roda(m);
});

const FORMAS_DE_JUNTAR = {
  squash: (m) => { g(m.raiz, 'merge', '-q', '--squash', `enabler/${ID}-b`); g(m.raiz, 'commit', '-q', '-m', 'squash'); },
  'rebase-merge': (m) => {
    g(m.raiz, 'switch', '-q', '-c', 'temporaria', `enabler/${ID}-b`); g(m.raiz, 'rebase', '-q', 'main');
    g(m.raiz, 'switch', '-q', 'main'); g(m.raiz, 'merge', '-q', '--ff-only', 'temporaria');
  },
  'cherry-pick': (m) => g(m.raiz, 'cherry-pick', `enabler/${ID}-b`),
};
for (const [nome, junta] of Object.entries(FORMAS_DE_JUNTAR)) {
  test(`cena-12-${nome} (outras-formas-de-juntar): entrega juntada por ${nome}, checkout aberto ⇒ entrega_fora_da_raiz; removido o checkout, a repetição roda`, () => {
    const m = mundo();
    const b = secundario(m);
    commitar(b, daEntrega(), 'entrega');
    commitar(m.raiz, { 'outro.txt': 'a base andou\n' }, 'base anda');
    junta(m);
    diarioDe(m);
    const r = recusa(m, 'entrega_fora_da_raiz');
    assert.deepEqual(obedecer(m, saidaDeRemover(r.mensagem)), [`git worktree remove '${b}'`]);
    roda(m);
  });
}

test('cena-12b (outras-formas-de-juntar): merge feito e um 2º checkout da entrega que não será mesclado ⇒ entrega_fora_da_raiz só com ele; removido, a repetição roda', () => {
  const { m, b } = mesclada();
  const c = secundario(m, 'exp');
  commitar(c, { 'src/exp.txt': 'x\n' }, 'experimento');
  const r = recusa(m, 'entrega_fora_da_raiz');
  assert.ok(r.mensagem.includes(c), r.mensagem);
  assert.equal(r.mensagem.includes(b), false, `o contido não é citado: ${r.mensagem}`);
  assert.match(r.aviso_plano, /2 checkouts/, 'o aviso não se perde na recusa');
  assert.deepEqual(obedecer(m, saidaDeRemover(r.mensagem)), [`git worktree remove '${c}'`]);
  roda(m);
});

test('cena-13 (executar-dois-checkouts): 2 secundários, os dois contidos ⇒ roda com aviso_plano', () => {
  const { m } = mesclada();
  secundario(m, 'c');
  roda(m, { avisoPlano: /2 checkouts/ });
});

test('cena-14 (executar-dois-checkouts): 2 secundários, 1 não contido, o 1º ou o 2º da lista ⇒ entrega_fora_da_raiz dizendo qual; os 2 fora ⇒ cita os 2', () => {
  for (const fora of [['b'], ['c'], ['b', 'c']]) {
    const { m, b } = mesclada();
    const checkouts = { b, c: secundario(m, 'c') };
    for (const s of fora) commitar(checkouts[s], { [`src/${s}.txt`]: 'x\n' }, `mais em ${s}`);
    const { mensagem } = recusa(m, 'entrega_fora_da_raiz');
    for (const [s, dir] of Object.entries(checkouts)) assert.equal(mensagem.includes(dir), fora.includes(s), `${s} em ${fora}: ${mensagem}`);
    assert.deepEqual(obedecer(m, saidaDoMerge(mensagem)), fora.map((s) => `git merge enabler/${ID}-${s}`));
    roda(m, { avisoPlano: /2 checkouts/ });
  }
});

test('cena-15 (executar-nao-comparou-nao-roda): a lista de checkouts acima do prazo, ou que falha, ou o config de origin não lido ⇒ plano_nao_conferido, que manda repetir; repetido, roda', () => {
  const casos = {
    'lista parada': [gitFalso('worktree', 'exec sleep 30'), /ETIMEDOUT/],
    'lista que falha': [gitFalso('worktree', 'exit 1'), /worktree list falhou/],
    // a 1ª leitura do config é a da política; a 2ª, a da conferência
    'config não lido': [gitFalso('for-each-ref', '[ "$n" -ge 2 ] && exit 1'), /git não leu/],
  };
  for (const [nome, [falso, causa]] of Object.entries(casos)) {
    const { m } = mesclada();
    const r = recusa(m, 'plano_nao_conferido', { env: falso.env });
    assert.ok(falso.usos() >= (nome === 'config não lido' ? 2 : 1), `${nome}: o git de mentira agiu`);
    assert.match(r.mensagem, causa, nome);
    assert.match(r.mensagem, /nada foi rodado nem gravado; repita/, nome);
    assert.doesNotMatch(r.mensagem, /leio da raiz/, `${nome}: não diz que leu o que recusou`);
    roda(m);
  }
});

test('cena-16 (executar-nao-comparou-nao-roda): plano.json do secundário ilegível ⇒ plano_nao_conferido com o caminho; também se ele deixa de abrir no meio da conferência', { skip: SEM_PERMISSAO }, () => {
  const { m, b } = mesclada();
  chmodSync(join(b, PLANO), 0o000);
  const r = recusa(m, 'plano_nao_conferido');
  assert.ok(r.mensagem.includes(join(b, PLANO)), r.mensagem);
  assert.match(r.mensagem, /repita/);
  assert.doesNotMatch(JSON.stringify(r), /leio da raiz/, 'não diz que leu o que recusou');
  chmodSync(join(b, PLANO), 0o644);
  roda(m);
  // o plano do secundário é o mais novo (o `log` o data) e fecha antes da comparação
  const { m: m2, b: b2 } = mesclada();
  commitar(b2, { [PLANO]: planoTxt(['T1', 'TB2']) }, 'task nova', 9);
  const falso = gitFalso('log', `chmod 000 '${join(b2, PLANO)}'`);
  const r2 = recusa(m2, 'plano_nao_conferido', { env: falso.env });
  assert.ok(falso.usos() >= 1);
  assert.match(r2.mensagem, /EACCES/);
});

test('cena-17 (executar-nao-comparou-nao-roda): o merge-base que falha ou não responde ⇒ git_falhou, que manda repetir; repetido, roda', () => {
  for (const [corpo, causa] of [['exec sleep 30', /ETIMEDOUT/], ['echo "fatal: quebrou" >&2; exit 128', /fatal: quebrou/]]) {
    const { m } = mesclada();
    secundario(m, 'c');
    const falso = gitFalso('merge-base', corpo);
    const r = recusa(m, 'git_falhou', { env: falso.env });
    assert.equal(falso.usos(), 1);
    assert.match(r.mensagem, causa);
    assert.match(r.mensagem, /nada foi rodado nem gravado; repita/);
    assert.match(r.aviso_plano, /2 checkouts/);
    roda(m, { avisoPlano: /2 checkouts/ });
  }
});

test('cena-18: o plano do secundário mudado e sem commit (empate) ⇒ roda com aviso_plano: é o que o decidir lê (limite declarado)', () => {
  const { m, b } = mesclada();
  writeFileSync(join(b, PLANO), planoTxt(['T1', 'TB2']));
  assert.equal(cli('decidir', b).decisao.tipo, 'subir', 'o decidir lê o da raiz');
  roda(m, { avisoPlano: /tem mudança sem commit/ });
});

test('cena-19 (registro-no-secundario-diz-o-que-fazer): registro.md commitado só no secundário ⇒ registro_nao_commitado cita o checkout e manda trazer a branch à raiz; feito, a repetição roda', () => {
  const m = mundo();
  const b = secundario(m);
  commitar(b, daEntrega(), 'entrega');
  commitar(m.raiz, { [PLANO]: planoTxt(['T1']) }, 'plano copiado');
  diarioDe(m);
  const r = recusa(m, 'registro_nao_commitado');
  assert.ok(r.mensagem.includes(b), r.mensagem);
  assert.match(r.mensagem, /traga a branch à raiz/);
  assert.doesNotMatch(r.mensagem, /loop\.mjs registro/, 'gerar de novo commitaria no secundário, em círculo');
  assert.deepEqual(obedecer(m, r.mensagem), [`git merge enabler/${ID}-b`]);
  roda(m);
});

test('cena-19-fora-da-base: a raiz fora da base ⇒ a mensagem do registro manda ir à base antes do merge', () => {
  const m = mundo();
  const b = secundario(m);
  commitar(b, daEntrega(), 'entrega');
  g(m.raiz, 'switch', '-q', '-c', `feat/${OUTRA}-x`);
  commitar(m.raiz, { [PLANO]: planoTxt(['T1']) }, 'plano copiado');
  diarioDe(m);
  assert.deepEqual(obedecer(m, recusa(m, 'registro_nao_commitado').mensagem), ['git switch main', `git merge enabler/${ID}-b`]);
  roda(m);
});

test('cena-19-sem-registro-em-lugar-nenhum: a mensagem manda gerar e depois trazer a branch; seguida ao pé da letra, a repetição roda', () => {
  const m = mundo();
  const b = secundario(m);
  commitar(b, { [PLANO]: planoTxt(['T1']), 'src/T1.txt': 'codigo da entrega\n' }, 'entrega');
  commitar(m.raiz, { [PLANO]: planoTxt(['T1']) }, 'plano copiado');
  diarioDe(m);
  const r = recusa(m, 'registro_nao_commitado');
  assert.ok(r.mensagem.includes(b), r.mensagem);
  assert.deepEqual(obedecer(m, r.mensagem), [`loop.mjs registro --entrega ${ID}`, `git merge enabler/${ID}-b`]);
  roda(m);
});

test('cena-19-dois-checkouts: 2 secundários e o registro em só 1 ⇒ a mensagem cita e traz só esse', () => {
  const m = mundo();
  const b = secundario(m);
  const c = secundario(m, 'c');
  commitar(c, daEntrega(), 'entrega');
  commitar(m.raiz, { [PLANO]: planoTxt(['T1']) }, 'plano copiado');
  diarioDe(m);
  const { mensagem } = recusa(m, 'registro_nao_commitado');
  assert.equal(mensagem.includes(b), false, mensagem);
  assert.deepEqual(obedecer(m, mensagem), [`git merge enabler/${ID}-c`]);
  roda(m, { avisoPlano: /2 checkouts/ });
});

test('cena-19-mensagem-de-antes: com a entrega no principal, ou sem checkout, ou com o registro da raiz mudado sem commit, a mensagem é a de antes, byte a byte', () => {
  const antes = (porque) => `${REGISTRO} ${porque}: rode \`loop.mjs registro --entrega ${ID}\` (gera e commita só ele); a entrega não sobe sem o registro no HEAD`;
  for (const noPrincipal of [true, false]) {
    const m = mundo();
    if (noPrincipal) g(m.raiz, 'switch', '-q', '-c', `enabler/${ID}-a`);
    commitar(m.raiz, { [PLANO]: planoTxt(['T1']) }, 'plano');
    diarioDe(m);
    assert.equal(recusa(m, 'registro_nao_commitado').mensagem, antes('não está no git'));
  }
  const { m } = mesclada();
  writeFileSync(join(m.raiz, REGISTRO), 'mudou\n');
  assert.equal(recusa(m, 'registro_nao_commitado').mensagem, antes('tem mudança sem commit'));
});

test('cena-20 (executar-contido-roda): raiz em branch sem id ou em HEAD solto, sem checkout da entrega ⇒ roda (limite declarado)', () => {
  for (const args of [['-c', 'ajuste-rapido'], ['--detach']]) {
    const { m, b } = mesclada();
    g(m.raiz, 'worktree', 'remove', b);
    g(m.raiz, 'switch', '-q', ...args);
    roda(m);
  }
});

/** A mesclada na base e a raiz na branch da B, que nasceu dela e tem código pela metade. */
function raizNaOutra({ comCheckout, branch = `feat/${OUTRA}-x` }) {
  const { m, b } = mesclada();
  if (!comCheckout) g(m.raiz, 'worktree', 'remove', b);
  g(m.raiz, 'switch', '-q', '-c', branch);
  commitar(m.raiz, { 'src/outra.txt': 'pela metade\n' }, 'outra');
  return m;
}
for (const [cena, comCheckout] of [['21', true], ['22', false]]) {
  test(`cena-${cena} (issue-deploy-raiz-de-outra): A mesclada, raiz na branch da B que a contém, ${comCheckout ? 'com' : 'sem'} checkout da A ⇒ raiz_em_outra_entrega; na base, a repetição roda sem o código da B`, () => {
    const m = raizNaOutra({ comCheckout });
    const r = recusa(m, 'raiz_em_outra_entrega');
    assert.ok(r.mensagem.includes(`feat/${OUTRA}-x`), r.mensagem);
    assert.deepEqual(obedecer(m, r.mensagem), ['git switch main']);
    assert.equal(existsSync(join(m.raiz, 'src', 'outra.txt')), false);
    roda(m);
  });
}

test('cena-21-branch-de-task: raiz na branch de task da B (wt/) ⇒ raiz_em_outra_entrega; na de task da própria entrega, contida, roda', () => {
  recusa(raizNaOutra({ comCheckout: true, branch: `wt/${OUTRA}-T1` }), 'raiz_em_outra_entrega');
  roda(raizNaOutra({ comCheckout: true, branch: `wt/${ID}-T1` }));
});

test('cena-21-id-padrao: a forma do id sai do config de origin: com LOJA-<n>, a branch LOJA-9 é de outra entrega e a GM-21 não é', () => {
  const na = (branch) => {
    const { m } = mesclada({ idPadrao: 'LOJA-\\d+' });
    g(m.raiz, 'switch', '-q', '-c', branch);
    return m;
  };
  recusa(na('feat/LOJA-9-x'), 'raiz_em_outra_entrega');
  roda(na(`feat/${OUTRA}-x`));
});

test('cena-23: a base com forma de id (RELEASE-2026) não é outra entrega ⇒ roda, com e sem checkout', () => {
  for (const comCheckout of [true, false]) {
    const { m, b } = mesclada({ base: 'RELEASE-2026' });
    if (!comCheckout) g(m.raiz, 'worktree', 'remove', b);
    roda(m);
  }
});

test('cena-24 (so-quando-vai-subir): entrega já entregue, com squash e checkout aberto, ou com a raiz na branch de outra ⇒ responde entregue, sem recusa nem campo novo', () => {
  const cenas = {
    8: (m) => { g(m.raiz, 'switch', '-q', '-c', `feat/${OUTRA}-x`); commitar(m.raiz, { 'src/outra.txt': 'x\n' }, 'outra'); },
    12: (m, b) => commitar(b, { 'src/mais.txt': 'x\n' }, 'fora da raiz'),
    plano: (m, b) => commitar(b, { [PLANO]: planoTxt(['T1'], 'Outro') }, 'plano novo', 9),
  };
  for (const [nome, montar] of Object.entries(cenas)) {
    const { m, b } = mesclada();
    roda(m);
    montar(m, b);
    const antes = bytesDoDiario(m);
    const r = cli('executar', m.raiz);
    assert.equal(r.ok, true, `${nome}: ${JSON.stringify(r)}`);
    assert.equal(r.decisao.tipo, 'entregue', nome);
    assert.equal('aviso_raiz' in r || 'aviso_plano' in r, false, nome);
    assert.equal(bytesDoDiario(m), antes);
  }
});

test('nao-subiu-como-antes (so-quando-vai-subir): decisão diferente de subir, com a raiz na branch de outra ⇒ nao_subiu', () => {
  const m = mundo();
  const b = secundario(m);
  commitar(b, daEntrega(), 'entrega');
  juntar(m, `enabler/${ID}-b`);
  diarioDe(m, ['T1'], { homolog: false });
  g(m.raiz, 'switch', '-q', '-c', `feat/${OUTRA}-x`);
  assert.notEqual(recusa(m, 'nao_subiu').decisao.tipo, 'subir');
});

// ───────────── a outra forma da saída (D4 "não"), em processo ─────────────

/** `executar` em processo, com o ambiente limpo e a forma pedida. */
async function emProcesso(m, opts = {}, env = {}) {
  const guardado = { ...process.env };
  const novo = envLimpo(env);
  for (const k of Object.keys(process.env)) if (!(k in novo)) delete process.env[k];
  Object.assign(process.env, novo);
  try { return await executarEntrega(m.raiz, { entrega: ID, ...opts }); } finally {
    for (const k of Object.keys(process.env)) if (!(k in guardado)) delete process.env[k];
    Object.assign(process.env, guardado);
  }
}

test('forma-avisa (D4 "não"): em "avisa" as cenas das 3 recusas rodam o deploy, com aviso_raiz dizendo o mesmo que a recusa', async () => {
  const cenas = {
    raiz_em_outra_entrega: () => raizNaOutra({ comCheckout: true }),
    entrega_fora_da_raiz: () => semMerge().m,
    plano_divergente: () => { const { m, b } = mesclada(); commitar(b, { [PLANO]: planoTxt(['T1', 'TB2']) }, 'task nova', 9); return m; },
  };
  for (const [erro, montar] of Object.entries(cenas)) {
    const m = montar();
    const dito = recusa(m, erro).mensagem.replace(/\. Nada foi rodado nem gravado$/, '');
    const r = await emProcesso(m, { formaDaRaiz: 'avisa' });
    assert.equal(r.ok, true, `${erro}: ${JSON.stringify(r)}`);
    assert.equal(deployRodou(m), true, erro);
    assert.equal(typeof r.aviso_raiz, 'string', `${erro}: sem aviso_raiz`);
    assert.ok(r.aviso_raiz.startsWith(`${erro}: ${dito}`), `${erro}: ${r.aviso_raiz}`);
    assert.doesNotMatch(r.aviso_raiz, /Nada foi rodado/);
    // plano divergente é também código fora da raiz: os 2 avisos saem
    assert.equal(/ \| entrega_fora_da_raiz: /.test(r.aviso_raiz), erro === 'plano_divergente', r.aviso_raiz);
  }
});

test('forma-avisa-nao-comparou: em "avisa" quem não comparou segue recusando (plano_nao_conferido e git_falhou)', async () => {
  for (const [arg, erro] of [['worktree', 'plano_nao_conferido'], ['merge-base', 'git_falhou']]) {
    const { m } = mesclada();
    const antes = bytesDoDiario(m);
    const falso = gitFalso(arg, 'exit 3');
    const r = await emProcesso(m, { formaDaRaiz: 'avisa' }, falso.env);
    assert.equal(r.erro, erro, JSON.stringify(r));
    assert.ok(falso.usos() >= 1);
    semEfeito(m, antes);
  }
});

test('forma-so-em-processo: o CLI não aceita a forma, e forma desconhecida recusa', async () => {
  const m = raizNaOutra({ comCheckout: true });
  const r = cli('executar', m.raiz, { extra: ['--formaDaRaiz', 'avisa'] });
  assert.equal(r.erro, 'uso');
  assert.equal((await emProcesso(m, { formaDaRaiz: 'outra' })).erro, 'raiz_em_outra_entrega');
  assert.equal(deployRodou(m), false);
});

// ───────────── correção da rodada 1 ─────────────

/** `fluxo.idPadrao` que aceita um id fora da forma padrão: a branch `feat/loja-9-x` só é de outra entrega para quem leu o config. */
const COM_LOJA = '(?:GM|loja)-\\d+';
function raizNaLoja(idPadrao = COM_LOJA) {
  const { m } = mesclada({ idPadrao });
  g(m.raiz, 'switch', '-q', '-c', 'feat/loja-9-x');
  commitar(m.raiz, { 'src/loja.txt': 'pela metade\n' }, 'loja');
  return m;
}

// for-each-ref: política, dirDoPlano, R. show: política (origin e HEAD), dirDoPlano, R
for (const [arg, vez, causa] of [['for-each-ref', 3, /git não leu refs\/remotes\/origin\/HEAD/], ['show', 4, /git não leu harness\.config\.json de origin\/HEAD/]]) {
  for (const forma of ['recusa', 'avisa']) {
    test(`config-nao-lido-${arg}-${forma}: raiz na branch de outra entrega com id próprio e a falha do git SÓ na leitura da pergunta R ⇒ plano_nao_conferido, nada roda; repetido, raiz_em_outra_entrega`, async () => {
      const m = raizNaLoja();
      const antes = bytesDoDiario(m);
      const falso = gitFalso(arg, `[ "$n" -eq ${vez} ] && { touch "${m.topo}/falhou"; exit 1; }`);
      const r = await emProcesso(m, { formaDaRaiz: forma }, falso.env);
      assert.equal(existsSync(join(m.topo, 'falhou')), true, `${arg}: a falha foi injetada`);
      assert.equal(r.erro, 'plano_nao_conferido', `${arg}, ${forma}: ${JSON.stringify(r)}`);
      assert.match(r.mensagem, causa);
      assert.ok(r.mensagem.includes(`de que entrega é a branch da raiz ${m.raiz}`), r.mensagem);
      assert.match(r.mensagem, /nada foi rodado nem gravado; repita/);
      semEfeito(m, antes);
      if (forma === 'recusa') recusa(m, 'raiz_em_outra_entrega');
    });
  }
}

const comTamanho = (n) => `${COM_LOJA}|${'x'.repeat(n - COM_LOJA.length - 1)}`;
for (const [nome, idPadrao] of [['vazio', ''], ['numero', 5], ['regex', '('], ['201', comTamanho(201)]]) {
  test(`id-padrao-invalido-${nome}: vale a forma padrão do id: a raiz na branch da ${OUTRA} ⇒ raiz_em_outra_entrega`, () => {
    const { m } = mesclada({ idPadrao });
    g(m.raiz, 'switch', '-q', '-c', `feat/${OUTRA}-x`);
    recusa(m, 'raiz_em_outra_entrega');
  });
}
test('id-padrao-limite-200: com 200 caracteres vale o declarado (loja-9 é de outra entrega)', () => { recusa(raizNaLoja(comTamanho(200)), 'raiz_em_outra_entrega'); });
test('id-padrao-limite-201: com 201 vale o padrão (loja-9 não é id) ⇒ roda', () => { roda(raizNaLoja(comTamanho(201))); });

const TROCAS_DA_RAIZ = {
  'outra-branch': [`switch -q feat/${OUTRA}-x`, (m) => recusa(m, 'raiz_em_outra_entrega')],
  'outra-branch-no-mesmo-commit': ['switch -q -c ajuste', (m) => roda(m)],
  'commit-novo': ['commit -q --allow-empty -m andou', (m) => roda(m)],
  'head-solto-no-mesmo-commit': ['switch -q --detach', (m) => roda(m)],
  'commit-na-escolha-do-plano': ['commit -q --allow-empty -m andou', (m) => roda(m), 'worktree'],
};
for (const [nome, [cmd, repetir, quando = 'merge-base']] of Object.entries(TROCAS_DA_RAIZ)) {
  for (const forma of ['recusa', 'avisa']) {
    test(`raiz-muda-no-meio-${nome}-${forma}: a raiz muda durante a conferência (no ${quando}) ⇒ plano_nao_conferido que manda repetir; a repetição decide pela raiz de agora`, async () => {
      const { m } = mesclada();
      g(m.raiz, 'switch', '-q', '-c', `feat/${OUTRA}-x`);
      commitar(m.raiz, { 'src/outra.txt': 'pela metade\n' }, 'outra');
      g(m.raiz, 'switch', '-q', 'main');
      const eraEm = g(m.raiz, 'rev-parse', 'HEAD').slice(0, 10);
      const antes = bytesDoDiario(m);
      const falso = gitFalso(quando, `"${GIT_REAL}" -C "${m.raiz}" ${cmd} || exit 9`);
      const r = await emProcesso(m, { formaDaRaiz: forma }, falso.env);
      assert.equal(falso.usos(), 1, nome);
      assert.equal(r.erro, 'plano_nao_conferido', `${nome}, ${forma}: ${JSON.stringify(r)}`);
      assert.match(r.mensagem, /mudou durante a conferência.*nada foi rodado nem gravado; repita/, nome);
      const naBranch = g(m.raiz, 'rev-parse', '--abbrev-ref', 'HEAD');
      const agora = `${naBranch === 'HEAD' ? 'HEAD solto' : naBranch} em ${g(m.raiz, 'rev-parse', 'HEAD').slice(0, 10)}`;
      assert.ok(r.mensagem.includes(`${m.raiz} mudou durante a conferência (era main em ${eraEm}, agora é ${agora})`), r.mensagem);
      semEfeito(m, antes);
      if (forma === 'recusa') repetir(m);
    });
  }
}

for (const [nome, vez, corpo, causa] of [['falha-no-comeco', 1, 'echo "fatal: quebrou" >&2; exit 128', /fatal: quebrou/], ['falha-no-fim', 2, 'echo "fatal: quebrou" >&2; exit 128', /fatal: quebrou/], ['parada-no-fim', 2, 'exec sleep 30', /ETIMEDOUT/]]) {
  test(`raiz-que-o-git-nao-le-${nome}: a leitura da branch e do commit da raiz não volta ⇒ git_falhou, que manda repetir; repetido, roda`, () => {
    const { m } = mesclada();
    const falso = gitFalso('--symbolic-full-name', `[ "$n" -eq ${vez} ] && { ${corpo}; }`);
    const r = recusa(m, 'git_falhou', { env: falso.env });
    assert.equal(falso.usos(), vez);
    assert.match(r.mensagem, causa);
    assert.match(r.mensagem, /nada foi rodado nem gravado; repita/);
    roda(m);
  });
}

/** Para um rebase com conflito no checkout `dir`. */
function rebaseParado(m, dir, { apply = false } = {}) {
  commitar(dir, { 'conflito.txt': 'daqui\n' }, 'daqui');
  const minha = g(dir, 'rev-parse', '--abbrev-ref', 'HEAD');
  g(dir, 'switch', '-q', '-c', 'sobre-o-que-rebasear', 'HEAD~1');
  commitar(dir, { 'conflito.txt': 'de la\n' }, 'de la');
  g(dir, 'switch', '-q', minha);
  assert.throws(() => g(dir, 'rebase', ...(apply ? ['--apply'] : []), 'sobre-o-que-rebasear'), 'o rebase para no conflito');
  assert.equal(g(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
}

const DE_REBASE = `rebase parado de enabler/${ID}-b`;
const SEM_BRANCH = {
  'sem-rebase': [(m, b) => g(b, 'switch', '-q', '--detach'), 'em HEAD solto'],
  'rebase-merge': [(m, b) => rebaseParado(m, b), DE_REBASE],
  'rebase-ponteiro-relativo': [(m, b) => {
    rebaseParado(m, b);
    writeFileSync(join(b, '.git'), `gitdir: ${relative(b, g(b, 'rev-parse', '--absolute-git-dir'))}\n`);
  }, DE_REBASE],
  'rebase-apply': [(m, b) => rebaseParado(m, b, { apply: true }), DE_REBASE],
};
for (const [nome, [montar, estado]] of Object.entries(SEM_BRANCH)) {
  test(`checkout-em-head-solto-${nome}: o checkout da entrega sem branch, fora da raiz ⇒ roda, com aviso_plano que cita o checkout e o estado dele`, () => {
    const { m, b } = mesclada();
    montar(m, b);
    // de uma subpasta da raiz: o ponteiro relativo se resolve pelo checkout, não por quem chama
    const { aviso_plano: aviso } = roda(m, { cwd: join(m.raiz, 'fake'), avisoPlano: /não comparei com a raiz/ });
    assert.ok(aviso.includes(`${b} (${estado})`), aviso);
  });
}

test('checkout-em-head-solto-soma: o aviso soma ao de 2 checkouts, cita cada um em HEAD solto e vai também na recusa', () => {
  const { m, b } = mesclada();
  const [s1, s2] = ['s1', 's2'].map((s) => { const d = secundario(m, s); g(d, 'switch', '-q', '--detach'); return d; });
  const c = secundario(m, 'c');
  commitar(c, { 'src/c.txt': 'x\n' }, 'fora');
  const { aviso_plano: aviso } = recusa(m, 'entrega_fora_da_raiz');
  assert.match(aviso, /2 checkouts.* \| não comparei com a raiz/);
  const [dosDois, dosSoltos] = aviso.split(' | ');
  for (const d of [s1, s2]) assert.ok(dosSoltos.includes(d) && !dosDois.includes(d), aviso);
  for (const d of [b, c]) assert.ok(!dosSoltos.includes(d), aviso);
});

const NAO_CONTA = {
  'rebase-de-outra-entrega': (m) => rebaseParado(m, secundario(m, 'x', OUTRA)),
  'rebase-de-branch-de-task': (m) => { const d = join(m.topo, 'task'); g(m.raiz, 'worktree', 'add', '-q', '-b', `wt/${ID}-T1`, d); rebaseParado(m, d); },
  'worktree-de-task-do-loop': (m) => g(m.raiz, 'worktree', 'add', '-q', '--detach', join(m.raiz, '.harness', 'worktrees', ID, 'T1')),
  'pasta-apagada': (m) => { const d = join(m.topo, 'apagada'); g(m.raiz, 'worktree', 'add', '-q', '--detach', d); renameSync(d, `${d}-movida`); },
  'entrega-no-principal': (m, b) => { g(b, 'switch', '-q', '--detach'); g(m.raiz, 'switch', '-q', '-c', `enabler/${ID}-a`); },
};
for (const [nome, montar] of Object.entries(NAO_CONTA)) {
  test(`head-solto-que-nao-conta-${nome}: ⇒ roda sem aviso`, () => {
    const { m, b } = mesclada();
    montar(m, b);
    roda(m);
  });
}

/** A raiz sai da base (HEAD solto, ou `branch`) e a base abre noutro checkout. */
function baseNoutro(m, branch) {
  g(m.raiz, 'switch', '-q', ...(branch === undefined ? ['--detach'] : ['-c', branch]));
  const dir = join(m.topo, 'a base');
  g(m.raiz, 'worktree', 'add', '-q', dir, 'main');
  return realpathSync(dir);
}

test('base-noutro-checkout-r: raiz na branch de outra entrega e a base aberta noutro checkout ⇒ a mensagem manda git switch --detach e diz onde a base está; seguida, a repetição roda', () => {
  const { m } = mesclada();
  const dir = baseNoutro(m, `feat/${OUTRA}-x`);
  commitar(m.raiz, { 'src/outra.txt': 'pela metade\n' }, 'outra');
  const { mensagem } = recusa(m, 'raiz_em_outra_entrega');
  assert.ok(mensagem.includes(`a base main está aberta em ${dir}`), mensagem);
  assert.deepEqual(obedecer(m, mensagem), ['git switch --detach main']);
  assert.equal(existsSync(join(m.raiz, 'src', 'outra.txt')), false);
  roda(m);
});

test('base-noutro-checkout-merge: o merge que falta, com a base aberta noutro checkout ⇒ a mensagem manda o merge lá e a raiz à ponta da base; seguida, o merge está na base e a repetição roda (entrega_fora_da_raiz e plano_divergente)', () => {
  const { m } = semMerge();
  const dir = baseNoutro(m);
  const { mensagem } = recusa(m, 'entrega_fora_da_raiz');
  assert.deepEqual(obedecer(m, saidaDoMerge(mensagem)), [`git -C '${dir}' merge enabler/${ID}-b`, 'git switch --detach main']);
  g(m.raiz, 'merge-base', '--is-ancestor', `enabler/${ID}-b`, 'main');
  roda(m);

  const { m: m2, b } = mesclada();
  const dir2 = baseNoutro(m2);
  commitar(b, { [PLANO]: planoTxt(['T1'], 'Outro') }, 'plano novo', 9);
  assert.deepEqual(obedecer(m2, saidaDoMerge(recusa(m2, 'plano_divergente').mensagem)), [`git -C '${dir2}' merge enabler/${ID}-b`, 'git switch --detach main']);
  roda(m2);
});

test('base-noutro-checkout-registro: registro.md só no secundário, com a base aberta noutro checkout ⇒ a mesma saída; seguida, a repetição roda', () => {
  const m = mundo();
  const b = secundario(m);
  commitar(b, daEntrega(), 'entrega');
  commitar(m.raiz, { [PLANO]: planoTxt(['T1']) }, 'plano copiado');
  diarioDe(m);
  const dir = baseNoutro(m);
  assert.deepEqual(obedecer(m, recusa(m, 'registro_nao_commitado').mensagem), [`git -C '${dir}' merge enabler/${ID}-b`, 'git switch --detach main']);
  roda(m);
});

test('base-noutro-checkout-apagado: a base presa a um checkout cuja pasta sumiu ⇒ a mensagem manda remover o registro dele e ir à base; seguida, a repetição roda', () => {
  const { m } = semMerge();
  const dir = baseNoutro(m);
  renameSync(dir, `${dir} movida`);
  assert.deepEqual(obedecer(m, saidaDoMerge(recusa(m, 'entrega_fora_da_raiz').mensagem)), [`git worktree remove '${dir}'`, 'git switch main', `git merge enabler/${ID}-b`]);
  assert.equal(g(m.raiz, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  roda(m);
});

test('repeticao-no-mesmo-processo:a repetição relê os checkouts: recusa pela branch da raiz, raiz na base, roda', async () => {
  const m = raizNaOutra({ comCheckout: true });
  assert.equal((await emProcesso(m)).erro, 'raiz_em_outra_entrega');
  g(m.raiz, 'switch', '-q', 'main');
  assert.equal((await emProcesso(m)).ok, true);
});

test('avisos-nao-se-perdem: a recusa leva o aviso da config; o evento que não grava antes do deploy leva aviso_plano e aviso_raiz', async () => {
  const { m } = semMerge({ semBase: true });
  assert.match(recusa(m, 'entrega_fora_da_raiz').aviso, /nenhuma base declarada/);
  const { m: m2 } = mesclada();
  const c = secundario(m2, 'c');
  g(m2.raiz, 'switch', '-q', '-c', `feat/${OUTRA}-x`);
  assert.match(recusa(m2, 'raiz_em_outra_entrega').aviso_plano, /2 checkouts/);
  g(m2.raiz, 'switch', '-q', 'main');
  commitar(c, { 'src/c.txt': 'x\n' }, 'fora');
  const antes = bytesDoDiario(m2);
  const r = await emProcesso(m2, { formaDaRaiz: 'avisa', append: () => ({ ok: false, erro: 'injetado' }) });
  assert.equal(r.erro, 'evento_nao_gravado', JSON.stringify(r));
  assert.match(r.aviso_plano, /2 checkouts/);
  assert.match(r.aviso_raiz, /^entrega_fora_da_raiz: /);
  semEfeito(m2, antes);
});

// ───────────── correção da rodada 2: leitura que falha nunca vira resposta ─────────────

const QUEBRA = 'echo "fatal: quebrou" >&2; exit 128';
/** O corpo do git de mentira que age só na `vez`-ésima vez. */
const soNa = (vez, corpo = QUEBRA) => `[ "$n" -eq ${vez} ] && { ${corpo}; }`;

/**
 * A mesclada com o plano do checkout mais novo (1 task a mais) e o merge dele na raiz mantendo o plano velho: o código está contido, e só a data dos 2 planos barra o deploy.
 */
function planoVelhoNaRaiz() {
  const { m, b } = mesclada();
  commitar(b, { [PLANO]: planoTxt(['T1', 'TB2']) }, 'task nova', 9);
  g(m.raiz, 'merge', '-q', '-s', 'ours', '--no-edit', `enabler/${ID}-b`);
  return { m, b };
}
/** A mesclada com o plano do checkout mudado e sem commit: o empate da cena-18. */
function planoSujoNoCheckout() {
  const { m, b } = mesclada();
  writeFileSync(join(b, PLANO), planoTxt(['T1', 'TB2']));
  return { m, b };
}
/** Plano na raiz, registro só no checkout da entrega. */
function registroSoNoCheckout() {
  const m = mundo();
  const b = secundario(m);
  commitar(b, daEntrega(), 'entrega');
  commitar(m.raiz, { [PLANO]: planoTxt(['T1']) }, 'plano copiado');
  diarioDe(m);
  return { m, b };
}
/** Tira a permissão de `alvo` durante `fn`. */
function trancado(alvo, fn) { chmodSync(alvo, 0o000); try { fn(); } finally { chmodSync(alvo, 0o755); } }

const LOGS = {
  'so-no-1o': [soNa(1), 2, /diferem/],
  'so-no-2o': [soNa(2), 2, /diferem/],
  'nos-dois': [`[ "$n" -le 2 ] && { ${QUEBRA}; }`, 2, /diferem/],
  sempre: [QUEBRA, 3, /fatal: quebrou/],
  parado: ['exec sleep 30', 3, /ETIMEDOUT/],
};
for (const [nome, [corpo, usosMin, causa]] of Object.entries(LOGS)) {
  for (const forma of nome === 'parado' ? ['recusa'] : ['recusa', 'avisa']) {
    test(`empate-falso-${nome}-${forma}: plano velho na raiz e o git log dos planos que não responde (${nome}) ⇒ plano_nao_conferido, nada roda; repetido, plano_divergente`, async () => {
      const { m } = planoVelhoNaRaiz();
      const antes = bytesDoDiario(m);
      const falso = gitFalso('log', corpo);
      const r = await emProcesso(m, { formaDaRaiz: forma }, falso.env);
      assert.ok(falso.usos() >= usosMin, `${nome}: o git de mentira agiu ${falso.usos()} vezes`);
      assert.equal(r.erro, 'plano_nao_conferido', JSON.stringify(r));
      assert.match(r.mensagem, causa);
      assert.match(r.mensagem, /nada foi rodado nem gravado; repita/);
      assert.doesNotMatch(JSON.stringify(r), /mesma data de commit/, 'não afirma o empate que não conferiu');
      semEfeito(m, antes);
      if (forma === 'recusa') recusa(m, 'plano_divergente');
    });
  }
}

// `log`: 1 e 2 são os do dirDoPlano; 3 e 4, a releitura. `status`: 1 é o do checkout sujo; 2, o do dirDoPlano; 3, a releitura
const RELEITURAS = {
  'log-3-falha': ['log', 3, QUEBRA, /fatal: quebrou/],
  'log-4-falha': ['log', 4, QUEBRA, /fatal: quebrou/],
  'log-4-parado': ['log', 4, 'exec sleep 30', /ETIMEDOUT/],
  'log-4-estranho': ['log', 4, 'echo ontem; exit 0', /ontem/],
  'status-3-falha': ['status', 3, QUEBRA, /fatal: quebrou/],
  'status-3-parado': ['status', 3, 'exec sleep 30', /ETIMEDOUT/],
};
for (const [nome, [arg, vez, corpo, causa]] of Object.entries(RELEITURAS)) {
  test(`empate-releitura-${nome}: empate verdadeiro e a releitura que não responde ⇒ plano_nao_conferido; repetida, roda`, () => {
    const { m } = planoSujoNoCheckout();
    const falso = gitFalso(arg, soNa(vez, corpo));
    const r = recusa(m, 'plano_nao_conferido', { env: falso.env });
    assert.equal(falso.usos(), vez);
    assert.match(r.mensagem, causa);
    roda(m, { avisoPlano: /tem mudança sem commit/ });
  });
}

test('empate-aviso: o status do dirDoPlano que falha não troca a causa dita no aviso; plano commitado nos 2 com a mesma data diz a mesma data', () => {
  const { m, b } = planoSujoNoCheckout();
  const falso = gitFalso('status', soNa(2));
  const { aviso_plano: aviso } = roda(m, { env: falso.env, avisoPlano: /sem commit$/ });
  assert.ok(falso.usos() >= 2);
  assert.equal(aviso, `plano lido: o de ${m.raiz}; o plano.json de ${b} difere e tem mudança sem commit`);

  const { m: m2, b: b2 } = mesclada();
  commitar(b2, { [PLANO]: planoTxt(['T1'], 'Outro') }, 'mesma data', 5);
  g(m2.raiz, 'merge', '-q', '-s', 'ours', '--no-edit', `enabler/${ID}-b`);
  roda(m2, { avisoPlano: /tem a mesma data de commit \(ou nenhuma\)$/ });
});

test('empate-plano-sem-commit: o plano do checkout nunca commitado (log vazio, rc 0) é resposta ⇒ roda com aviso_plano', () => {
  const m = mundo();
  const b = secundario(m);
  commitar(b, { 'src/T1.txt': 'codigo da entrega\n' }, 'entrega');
  juntar(m, `enabler/${ID}-b`);
  commitar(m.raiz, { [PLANO]: planoTxt(['T1']), [REGISTRO]: 'registro de fixture\n' }, 'plano na raiz');
  diarioDe(m);
  mkdirSync(pasta(b), { recursive: true });
  writeFileSync(join(b, PLANO), planoTxt(['T1', 'TB2']));
  assert.equal(g(b, 'log', '--format=%ct', '--', PLANO), '');
  roda(m, { avisoPlano: /tem mudança sem commit/ });
});

test('empate-raiz-sem-commit: o plano da raiz não rastreado (log vazio) também é resposta: segue, e o código fora da raiz é que recusa', () => {
  const m = mundo();
  const b = secundario(m);
  commitar(b, daEntrega(['T1', 'TB2']), 'entrega');
  commitar(m.raiz, { [REGISTRO]: 'registro de fixture\n' }, 'só o registro');
  writeFileSync(join(m.raiz, PLANO), planoTxt(['T1']));
  diarioDe(m);
  assert.match(recusa(m, 'entrega_fora_da_raiz').aviso_plano, /mesma data de commit \(ou nenhuma\)$/);
});

/** `git` de mentira que falha só na `k`-ésima chamada, qualquer que seja; `chamadas()` = os argumentos de cada uma, na ordem. */
function gitQueFalhaNa(k) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'executar-vez-')));
  writeFileSync(join(dir, 'vezes'), '');
  writeFileSync(join(dir, 'git'), `#!/bin/sh\necho "$*" >> "${dir}/vezes"\n[ "$(wc -l < "${dir}/vezes")" -eq ${k} ] && { ${QUEBRA}; }\nexec "${GIT_REAL}" "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  return { env: { PATH: `${dir}:${process.env.PATH}` }, chamadas: () => readFileSync(join(dir, 'vezes'), 'utf8').trim().split('\n') };
}
/** Toda chamada de git do `executar` até a recusa, na ordem: [o que ela tem, o erro quando só ela falha]. */
const LEITURAS = [
  ['--git-common-dir', 'fora_de_repo'],
  ['--show-toplevel', 'git_falhou'],
  ['ls-files', 'git_falhou'],
  ['diff --quiet', 'git_falhou'],
  ['for-each-ref', 'git_falhou'],
  [' show ', 'git_falhou'],
  ['show HEAD:', 'plano_divergente'], // a base vem de origin e é a mesma do HEAD: esta falha não muda nada
  ['status', 'git_falhou'],
  ['--symbolic-full-name', 'git_falhou'],
  ['worktree list', 'plano_nao_conferido'],
  ['for-each-ref', 'plano_nao_conferido'],
  [' show ', 'plano_nao_conferido'],
  ['log -1', 'plano_nao_conferido'],
  ['log -1', 'plano_nao_conferido'],
  ['for-each-ref', 'plano_nao_conferido'],
  [' show ', 'plano_nao_conferido'],
  ['ls-tree', 'plano_nao_conferido'],
  ['show HEAD:', 'plano_nao_conferido'],
];
test('cada-leitura-falha: plano velho na raiz e o git que falha 1 vez, em CADA chamada, uma por uma ⇒ nenhuma roda, e o erro diz a leitura que falhou', () => {
  const { m } = planoVelhoNaRaiz();
  const inteira = gitQueFalhaNa(0);
  recusa(m, 'plano_divergente', { env: inteira.env });
  const chamadas = inteira.chamadas();
  assert.equal(chamadas.length, LEITURAS.length, `a tabela cobre toda chamada: ${chamadas.join('\n')}`);
  for (const [i, [oQue, erro]] of LEITURAS.entries()) {
    assert.ok(chamadas[i].includes(oQue), `${i + 1}: ${chamadas[i]} não é ${oQue}`);
    const falso = gitQueFalhaNa(i + 1);
    const r = recusa(m, erro, { env: falso.env });
    assert.ok(falso.chamadas().length > i, `${oQue}: a falha foi usada`);
    if (erro !== 'plano_divergente') assert.match(r.mensagem, /fatal: quebrou|git não leu|diferem|git worktree list falhou/, `${i + 1} ${oQue}`);
  }
});

for (const arg of ['for-each-ref', 'show']) {
  test(`politica-nao-lida-${arg}: a 1ª leitura do config de origin que falha não vira "sob demanda": git_falhou que diz a causa; a já entregue segue respondendo entregue`, () => {
    const { m } = mesclada();
    const falso = () => gitFalso(arg, soNa(1));
    const { mensagem } = recusa(m, 'git_falhou', { env: falso().env });
    assert.match(mensagem, /a política da entrega .*git não leu/);
    assert.match(mensagem, /nada foi rodado nem gravado; repita/);
    roda(m);
    const usado = falso();
    const r = cli('executar', m.raiz, { env: usado.env });
    assert.ok(usado.usos() >= 1);
    assert.equal(r.decisao?.tipo, 'entregue', JSON.stringify(r));
  });
}
test('politica-nao-lida-com-politica-no-plano: não vira politica_afrouxada', () => {
  const { m } = mesclada();
  commitar(m.raiz, { [PLANO]: `${JSON.stringify({ ...JSON.parse(planoTxt(['T1'])), politica_entrega: { politica: 'continua', exige_prod: false } })}\n` }, 'política no plano', 9);
  assert.match(recusa(m, 'git_falhou', { env: gitFalso('for-each-ref', soNa(1)).env }).mensagem, /a política da entrega/);
  // no decidir a 1ª leitura é a do checkout; a 2ª, a da política
  assert.equal(cli('decidir', m.raiz, { env: gitFalso('for-each-ref', '[ "$n" -ge 2 ] && exit 1').env }).erro, 'politica_afrouxada', 'o decidir não muda');
});

test('pausa-nao-lida: PAUSAR no checkout de onde o comando roda e o git que não diz o topo dele ⇒ git_falhou; com o git, pausado; PAUSAR que não se deixa ler também para', { skip: SEM_PERMISSAO }, () => {
  const { m, b } = mesclada();
  writeFileSync(join(b, '.harness', 'PAUSAR'), '');
  const falso = gitFalso('--show-toplevel', QUEBRA);
  assert.match(recusa(m, 'git_falhou', { cwd: b, env: falso.env }).mensagem, /PAUSAR.*fatal: quebrou.*repita/);
  assert.equal(falso.usos(), 1);
  assert.match(recusa(m, 'pausado', { cwd: b }).mensagem, /PAUSAR presente/);
  trancado(join(b, '.harness'), () => assert.match(recusa(m, 'pausado', { cwd: b }).mensagem, /PAUSAR.*EACCES/));
  writeFileSync(join(m.raiz, '.harness', 'PAUSAR'), '');
  recusa(m, 'pausado', { env: gitFalso('--show-toplevel', QUEBRA).env }); // na raiz a pausa vale mesmo com o git que falha
});

test('pausa-ausente: .harness que é um arquivo no checkout de onde o comando roda não é pausa ⇒ roda', () => {
  const { m } = mesclada();
  const d = join(m.topo, 'ajuste');
  g(m.raiz, 'worktree', 'add', '-q', '-b', 'ajuste', d, 'main~1');
  assert.equal(existsSync(join(d, '.harness')), false);
  writeFileSync(join(d, '.harness'), 'x\n');
  roda(m, { cwd: d });
});

test('branch-nao-lida: sem --entrega e com o git que não diz a branch ⇒ entrega_nao_inferida com a causa, e não uma branch vazia', async () => {
  const { m } = mesclada();
  const falso = gitFalso('--abbrev-ref', QUEBRA);
  const r = await emProcesso(m, { entrega: undefined }, falso.env);
  assert.equal(falso.usos(), 1);
  assert.equal(r.erro, 'entrega_nao_inferida');
  assert.match(r.mensagem, /não li a branch .*fatal: quebrou.*--entrega/);
  assert.match((await emProcesso(m, { entrega: undefined })).mensagem, /não achei a entrega na branch "main"; passe --entrega <ID>$/);
});

const REGISTRO_LEITURAS = {
  'lista-de-checkouts': ['worktree', QUEBRA, /worktree list falhou/],
  'config-de-origin': ['for-each-ref', soNa(2), /git não leu/],
  'arvore-da-branch': ['ls-tree', soNa(1), /fatal: quebrou/],
  'config-do-head': ['HEAD', QUEBRA, /fatal: quebrou/],
};
for (const [nome, [arg, corpo, causa]] of Object.entries(REGISTRO_LEITURAS)) {
  test(`registro-nao-lido-${nome}: registro.md só no secundário e a leitura que falha ⇒ git_falhou que manda repetir, e não uma instrução errada`, () => {
    const { m } = registroSoNoCheckout();
    const falso = gitFalso(arg, corpo);
    const { mensagem } = recusa(m, 'git_falhou', { env: falso.env });
    assert.ok(falso.usos() >= 1);
    assert.match(mensagem, causa);
    assert.match(mensagem, /repita/);
    assert.doesNotMatch(mensagem, /loop\.mjs registro|git merge/);
  });
}

test('checkout-que-nao-se-le: a pasta que guarda o plano novo do checkout, ou o checkout inteiro, sem permissão ⇒ plano_nao_conferido, e não "sem checkout"; com permissão, plano_divergente', { skip: SEM_PERMISSAO }, () => {
  const { m, b } = planoVelhoNaRaiz();
  for (const alvo of [join(b, '.harness'), b]) {
    trancado(alvo, () => {
      const r = recusa(m, 'plano_nao_conferido');
      assert.match(r.mensagem, /EACCES/);
      assert.ok(r.mensagem.includes(b), r.mensagem);
      assert.match(r.mensagem, /repita/);
    });
  }
  recusa(m, 'plano_divergente');
});

test('checkout-em-pasta-trancada: a pasta que guarda o checkout, sem permissão, não é checkout apagado ⇒ plano_nao_conferido; com permissão, entrega_fora_da_raiz', { skip: SEM_PERMISSAO }, () => {
  const { m, b } = semMerge();
  const cofre = join(m.topo, 'cofre');
  mkdirSync(cofre);
  g(m.raiz, 'worktree', 'move', b, join(cofre, 'b'));
  trancado(cofre, () => assert.match(recusa(m, 'plano_nao_conferido').mensagem, /checkout ilegível: .*cofre\/b \(EACCES\)/));
  recusa(m, 'entrega_fora_da_raiz');
});

test('checkout-com-plano-que-e-pasta: plano.json do checkout ausente é resposta e roda; sendo uma pasta, existe e não se lê ⇒ plano_nao_conferido', () => {
  const { m, b } = mesclada();
  renameSync(join(b, PLANO), join(b, `${PLANO}.movido`));
  mkdirSync(join(b, PLANO));
  assert.ok(recusa(m, 'plano_nao_conferido').mensagem.includes(`plano.json ilegível em ${join(b, PLANO)} (não é arquivo)`));
  renameSync(join(b, PLANO), join(b, `${PLANO}.pasta`));
  roda(m);
});

test('checkout-apagado: a pasta do checkout da entrega sumiu, com o registro no git ⇒ é ausência, e roda', () => {
  const { m, b } = mesclada();
  renameSync(b, `${b} movida`);
  roda(m);
});

test('checkout-trancado-que-nao-conta: checkout sem permissão de outra entrega ou de task não barra, nem o da entrega com ela no principal', { skip: SEM_PERMISSAO }, () => {
  for (const branch of [`enabler/${OUTRA}-x`, `wt/${ID}-T1`]) {
    const { m } = mesclada();
    const d = join(m.topo, 'outro');
    g(m.raiz, 'worktree', 'add', '-q', '-b', branch, d);
    trancado(d, () => roda(m));
  }
  const { m, b } = mesclada();
  g(m.raiz, 'switch', '-q', '-c', `enabler/${ID}-a`);
  trancado(b, () => roda(m));
});

test('checkout-trancado-no-registro: registro.md só no secundário sem permissão ⇒ git_falhou com o caminho, e não "gere o registro"', { skip: SEM_PERMISSAO }, () => {
  const { m, b } = registroSoNoCheckout();
  trancado(b, () => {
    const { mensagem } = recusa(m, 'git_falhou');
    assert.ok(mensagem.includes(b) && /EACCES/.test(mensagem), mensagem);
  });
  // com a entrega no principal ninguém olha os outros checkouts
  g(m.raiz, 'switch', '-q', '-c', `enabler/${ID}-a`);
  trancado(b, () => assert.match(recusa(m, 'registro_nao_commitado').mensagem, /registro\.md não está no git: rode/));
});

test('checkout-trancado-em-head-solto: ⇒ roda, e o aviso o cita', { skip: SEM_PERMISSAO }, () => {
  const { m } = mesclada();
  const d = secundario(m, 'solto');
  g(d, 'switch', '-q', '--detach');
  trancado(d, () => roda(m, { avisoPlano: /solto \(em HEAD solto\)/ }));
});

test('checkout-trancado-com-a-base: a base aberta num checkout sem permissão não é pasta apagada: a mensagem não manda removê-lo', { skip: SEM_PERMISSAO }, () => {
  const { m } = semMerge();
  const dir = baseNoutro(m);
  trancado(dir, () => assert.equal(recusa(m, 'entrega_fora_da_raiz').mensagem.includes(`git worktree remove '${dir}'`), false));
});

/** Só o HEAD declara a base (origin não a traz): a raiz está na base RELEASE-2026, com forma de id. `noHead` troca o texto do config do HEAD; `null` o apaga. */
function baseSoNoHead(noHead = (cfg) => JSON.stringify({ ...cfg, entrega: { ...cfg.entrega, base: 'RELEASE-2026' } })) {
  const { m } = mesclada({ base: 'RELEASE-2026', semBase: true });
  const novo = noHead(JSON.parse(readFileSync(join(m.raiz, 'harness.config.json'), 'utf8')));
  if (novo === null) { g(m.raiz, 'rm', '-q', 'harness.config.json'); g(m.raiz, 'commit', '-q', '-m', 'sem config'); } else commitar(m.raiz, { 'harness.config.json': novo }, 'config do HEAD');
  return m;
}
// `HEAD:harness.config.json`: 1 é a leitura da política; 2, a releitura
for (const [nome, arg, vez, causa, corpo = QUEBRA] of [
  ['na-politica', 'HEAD:harness.config.json', 1, /outra resposta/],
  ['na-politica-outra-base', 'HEAD:harness.config.json', 1, /outra resposta/, `echo '{"entrega":{"base":"outra"}}'; exit 0`],
  ['na-releitura', 'HEAD:harness.config.json', 2, /fatal: quebrou/],
  ['na-listagem', 'ls-tree', 1, /fatal: quebrou/],
]) {
  test(`base-do-head-nao-lida-${nome}: a base só está no config do HEAD e o git não o lê ⇒ plano_nao_conferido, e não "a raiz é de outra entrega"; repetido, roda`, () => {
    const m = baseSoNoHead();
    const falso = gitFalso(arg, soNa(vez, corpo));
    const { mensagem } = recusa(m, 'plano_nao_conferido', { env: falso.env });
    assert.ok(falso.usos() >= vez);
    assert.match(mensagem, causa);
    assert.match(mensagem, /base da entrega/);
    roda(m);
  });
}
test('base-divergente-nao-lida: origin e HEAD declaram bases diferentes e a 1ª leitura do HEAD falha ⇒ o aviso da divergência não some calado: plano_nao_conferido; repetido, roda com ele', () => {
  const { m } = mesclada();
  const cfg = JSON.parse(readFileSync(join(m.raiz, 'harness.config.json'), 'utf8'));
  commitar(m.raiz, { 'harness.config.json': JSON.stringify({ ...cfg, entrega: { ...cfg.entrega, base: 'outra' } }) }, 'outra base');
  assert.match(recusa(m, 'plano_nao_conferido', { env: gitFalso('HEAD:harness.config.json', soNa(1)).env }).mensagem, /base da entrega/);
  assert.match(roda(m).aviso, /base divergente/);
});
test('base-do-head-com-git-dir: GIT_DIR de outro repositório no ambiente não troca a base relida ⇒ roda', () => {
  const m = baseSoNoHead();
  roda(m, { env: { GIT_DIR: join(m.topo, 'origin.git') } });
});
test('base-do-head-vazio-legitimo: config do HEAD ausente, que não é JSON ou que não é objeto é resposta: vale main ⇒ raiz_em_outra_entrega (RELEASE-2026 tem forma de id)', () => {
  for (const texto of [null, '{', '[]', 'null', '5']) recusa(baseSoNoHead(() => texto), 'raiz_em_outra_entrega');
});

test('base-em-rebase-noutro-checkout: a base num rebase parado noutro checkout ⇒ a mensagem diz qual e manda terminá-lo; seguida, o merge entra na base e a repetição roda', () => {
  const { m } = semMerge();
  const dir = baseNoutro(m);
  rebaseParado(m, dir);
  const trecho = saidaDoMerge(recusa(m, 'entrega_fora_da_raiz').mensagem);
  assert.ok(trecho.includes(`a base main está num rebase parado em ${dir}`), trecho);
  const [terminar, ...resto] = comandosDe(trecho);
  assert.equal(terminar, `git -C '${dir}' rebase --continue`);
  assert.deepEqual(resto, [`git -C '${dir}' merge enabler/${ID}-b`, 'git switch --detach main']);
  writeFileSync(join(dir, 'conflito.txt'), 'resolvido\n');
  g(dir, 'add', 'conflito.txt');
  execFileSync('sh', ['-c', terminar], { cwd: m.raiz, env: envLimpo({ GIT_EDITOR: 'true' }), stdio: 'pipe' });
  obedecer(m, resto.map((c) => `\`${c}\``).join(' '));
  g(m.raiz, 'merge-base', '--is-ancestor', `enabler/${ID}-b`, 'main');
  roda(m);
});

test('passos-em-ordem: cada passo só vale se o anterior deu certo: a recusa do git no switch nunca leva ao merge em HEAD solto', () => {
  const { m } = semMerge();
  g(m.raiz, 'switch', '-q', '--detach');
  rebaseParado(m, secundario(m, 'x', OUTRA)); // rebase de outra branch não prende a base
  const { mensagem } = recusa(m, 'entrega_fora_da_raiz');
  assert.ok(mensagem.includes(`\`git switch main\` e, só se der certo, \`git merge enabler/${ID}-b\``), mensagem);
});
