/**
 * GM-37 T13 (REQ-PAR-1): os leitores que partem da raiz da SESSÃO (Stop, relógio, cartão de início, custo do subagent e a guarda) leem o plano da entrega e o diário
 * certos quando a sessão está num checkout secundário (a #112): o diário é o da raiz principal, o plano o do checkout da entrega (`dirDoPlano`, T2).
 * Cada cena sobe um repositório git descartável com um checkout secundário B (branch `enabler/GM-10-b`) e roda o script real; nenhum `claude`.
 * Tabela script × estado (plano: só em B, só na raiz, nos dois; diário: na raiz principal, ausente, ilegível; git parado) com a cena de cada célula no fim do arquivo.
 * Mutações: test/mutacoes/gm37-t13.json.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, renameSync, chmodSync, cpSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync, execFileSync } from 'node:child_process';
import * as diario from '../dist/diario.js';
import { entregaPublicada, raizDoDiario, dirDoPlanoPorArquivo, principalCarregaEntrega, lugaresDaEntrega, outrosPlanosQueContam } from '../dist/guarda.js';
import { AQUI, CONFIG_PADRAO, ambiente, g, novoTmp } from './_loop-cli-helpers.mjs';
import { rodarBruto, fecharPendenciasNoDiario } from './_adaptador-helpers.mjs';
import { prazoDoGit } from '../scripts/stop-loop.mjs';
import { oQueDizerDoPlano } from '../scripts/relogio.mjs';
import { dirDoPlano, esquecerWorktrees } from '../lib/base-entrega.mjs';

const GATES = join(AQUI, '..');
const STOP = join(GATES, 'scripts', 'stop-loop.mjs');
const RELOGIO = join(GATES, 'scripts', 'relogio.mjs');
const CARTAO = join(GATES, 'scripts', 'cartao-sessao.mjs');
const USO = join(GATES, 'scripts', 'uso-subagent.mjs');
const ONBOARDING = { ...CONFIG_PADRAO, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
const T = (id) => ({ id, deps: [], arquivos: [`src/${id.toLowerCase()}.txt`] });
const PLANO_B = { entrega: 'GM-10', tasks: [T('T1'), T('TB2')] };
const PLANO_R = { entrega: 'GM-10', tasks: [T('T1'), T('TR2')] };
/** Dona de outra sessão cujo processo não existe: morta (a task em voo dela se retoma). */
const DONA_S9 = { sessao: 'S9', pid: 99999999, inicio: 'Mon Jan  1 00:00:00 2026', config: 'a'.repeat(12) };
const H = 'a'.repeat(64);
/** Uma task do começo ao fim, por eventos que o núcleo aceita (iniciada, concluída, aprovada, integrada): o diário real, não o que parece um. */
const INTEGRADA = (t) => [['task.iniciada', { task: t, papel: 'implementador' }], ['task.concluida', { task: t, sha: 'a'.repeat(40) }], ['review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }], ['task.integrada', { task: t, sha: 'a'.repeat(40) }]];

// `claude` falso: a volta do relógio que abriria um turno consulta as sessões (`claude agents`); aqui ele devolve a lista vazia e nenhuma sessão real roda.
/** O git desta máquina faz repositório reftable? Sem isso as cenas de reftable não rodam (a prova do produto é por arquivo e vale nas outras). */
function reftableDisponivel() {
  const t = novoTmp('t13-rt-');
  return spawnSync('git', ['init', '-q', '--ref-format=reftable', join(t, 'r')], { encoding: 'utf8' }).status === 0;
}
const FERR = novoTmp('t13-ferr-');
writeFileSync(join(FERR, 'claude'), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });

/**
 * Repositório com o principal em `main` (config com onboarding) e o checkout secundário B na branch da entrega GM-10.
 * `plano`: onde o `plano.json` está: 'sec' (só em B, a #112), 'raiz' (só na raiz principal), 'ambos' (os dois, diferentes), 'nenhum'.
 * `emVoo`: T1 iniciada no diário da raiz principal por outra sessão (morta). `pastaNaRaiz`: a pasta da entrega existe na raiz principal.
 */
function cena({ plano = 'sec', emVoo = true, pastaNaRaiz = true, eventos = [], reftable = false, datas = null, outros = [], principalNaEntrega = false } = {}) {
  // `reftable`: o repositório nasce no formato reftable (o `HEAD` de cada registro de worktree traz `refs/heads/.invalid`); o formato só vale na criação
  const formato = process.env.GIT_DEFAULT_REF_FORMAT;
  if (reftable) process.env.GIT_DEFAULT_REF_FORMAT = 'reftable';
  let amb;
  try { amb = ambiente({ branch: 'main', plano: null, config: ONBOARDING }); } finally { if (formato === undefined) delete process.env.GIT_DEFAULT_REF_FORMAT; else process.env.GIT_DEFAULT_REF_FORMAT = formato; }
  // `principalNaEntrega`: a branch do principal também carrega a entrega (linha 1 da tabela do contrato)
  if (principalNaEntrega) g(amb.dir, 'checkout', '-q', '-b', 'enabler/GM-10-a');
  const b = join(novoTmp('t13-b-'), 'b');
  g(amb.dir, 'worktree', 'add', '-q', '-b', 'enabler/GM-10-b', b);
  // `outros`: checkouts a mais, cada um `{branch}` (outro checkout da entrega, ou a worktree de uma task `wt/…`), criados em pasta nova
  const extras = outros.map((o) => { const d = join(novoTmp('t13-x-'), 'x'); g(amb.dir, 'worktree', 'add', '-q', '-b', o.branch, d); return d; });
  const grava = (raiz, p) => {
    mkdirSync(join(raiz, '.harness', 'entregas', 'GM-10'), { recursive: true });
    writeFileSync(join(raiz, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify(p));
  };
  if (plano === 'sec' || plano === 'ambos') grava(b, PLANO_B);
  if (plano === 'raiz' || plano === 'ambos') grava(amb.dir, PLANO_R);
  // `datas`: commita o plano de cada checkout que o tem, na data dada (segundos desde 1970): é o que a escolha por data lê; sem `datas` os planos ficam só no disco
  if (datas !== null) for (const [onde, raiz] of [['raiz', amb.dir], ['sec', b]]) if (datas[onde] !== undefined) commitaPlano(raiz, datas[onde]);
  const lista = [...(emVoo ? [['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA_S9 }]] : []), ...eventos];
  if (lista.length > 0) amb.semear(lista);
  if (!pastaNaRaiz) rmSync(amb.entregas, { recursive: true, force: true });
  return { amb, b, extras, principal: amb.dir, pastaPrincipal: amb.entregas, pastaB: join(b, '.harness', 'entregas', 'GM-10'), sem: join(amb.dir, '.harness', 'entregas', '_sem-id') };
}

/** Commita o plano da entrega no checkout, com a data de autor e de commit dadas (segundos). */
function commitaPlano(raiz, epoch) {
  const rel = '.harness/entregas/GM-10/plano.json';
  g(raiz, 'add', '-f', rel);
  execFileSync('git', ['-C', raiz, 'commit', '-q', '-m', 'plano', '--', rel], { env: { ...process.env, GIT_AUTHOR_DATE: `${epoch} +0000`, GIT_COMMITTER_DATE: `${epoch} +0000` }, stdio: 'pipe' });
}

const ambienteDe = (c, extra = {}, projeto = c.b) => {
  const env = { ...c.amb.env, PATH: `${FERR}:${c.amb.env.PATH}`, GABARITO_ESTADO_DIR: join(c.amb.tmpSistema, 'estado'), ...extra };
  if (projeto === null) delete env.CLAUDE_PROJECT_DIR; else env.CLAUDE_PROJECT_DIR = projeto;
  return env;
};
const jsonDe = (t) => { try { return t.trim() === '' ? null : JSON.parse(t); } catch { return null; } };

function stop(c, { cwd = c.b, projeto = c.b, extra = {}, entrada = {}, script = STOP, timeout } = {}) {
  const r = spawnSync(process.execPath, [script], { cwd, input: JSON.stringify({ session_id: 'S1', cwd, background_tasks: [], ...entrada }), encoding: 'utf8', env: ambienteDe(c, extra, projeto), timeout });
  return { rc: r.status, stdout: r.stdout, stderr: r.stderr, json: jsonDe(r.stdout) };
}
function relogio(c, { cwd = c.b, projeto = c.b, extra = {}, script = RELOGIO } = {}) {
  const r = spawnSync(process.execPath, [script, 'volta'], { cwd, input: JSON.stringify({ agentes: [], propria: 'S1', ocupada: false }), encoding: 'utf8', env: ambienteDe(c, extra, projeto) });
  return { rc: r.status, json: jsonDe(r.stdout), stderr: r.stderr };
}
function cartao(c, { origem = 'clear', cwd = c.b, projeto = c.b, extra = {}, script = CARTAO, pluginRoot = join(GATES, '..') } = {}) {
  const r = spawnSync(process.execPath, [script, '--hook', '--plugin-root', pluginRoot], { cwd, input: JSON.stringify({ session_id: 'S1', source: origem, hook_event_name: 'SessionStart' }), encoding: 'utf8', env: ambienteDe(c, extra, projeto) });
  return { rc: r.status, json: jsonDe(r.stdout), stderr: r.stderr, texto: r.stdout };
}
function proxima(c, cwd = c.b) {
  const r = c.amb.cli(['proxima', '--sessao', 'S1'], { cwd });
  return { rc: r.rc, j: r.j };
}
const eventosEm = (pasta) => (existsSync(pasta) ? readdirSync(pasta).filter((n) => /^events\..+\.jsonl$/.test(n)).flatMap((n) => readFileSync(join(pasta, n), 'utf8').split('\n').filter(Boolean).map((l) => ({ arquivo: n, ...JSON.parse(l) }))) : []);
const tiposEm = (pasta, tipo) => eventosEm(pasta).filter((e) => e.tipo === tipo);
const mudo = (r) => { assert.equal(r.rc, 0, r.stderr); assert.equal(r.stdout, '', `esperava silêncio: ${r.stdout}`); };

/** Um `git` que roda o de verdade e deixa 1 linha por chamada em `registro`; `trava`: subcomandos que ficam parados 30 s (o `exec` não deixa filho). Devolve a pasta que vai no PATH. */
function gitFalso({ registro, trava = [], lento = 0, quebra = [], lentoEm = [] }) {
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const bin = novoTmp('t13-git-');
  const casos = [
    ...lentoEm.map(([q, seg]) => `case " $* " in *" ${q} "*) sleep ${seg};; esac`), // `lentoEm`: [subcomando, segundos] demora só aquele subcomando
    ...quebra.map((q) => `case " $* " in *" ${q} "*) echo boom >&2; exit 128;; esac`),
    ...trava.map((q) => `case " $* " in *" ${q} "*) exec sleep 30;; esac`),
  ].join('\n');
  writeFileSync(join(bin, 'git'), `#!/bin/sh\necho "$*" >> ${registro}\n${lento > 0 ? `sleep ${lento}\n` : ''}${casos}\nexec ${real} "$@"\n`, { mode: 0o755 });
  return bin;
}
/**
 * O Stop ou o relógio com relógio e git simulados, sem relógio de parede: `Date.now` só anda com o git, `lentoMs` por chamada (ou o prazo recebido, quando ele estoura), e a partida do processo fica `partidaMs` antes da 1ª linha.
 * Devolve o que vai no `extra` (NODE_OPTIONS com o preload) e `lidas()`: por chamada de git `{args, prazo, gasto}`, o prazo que ela recebeu e o gasto desde a partida depois dela.
 */
function simulado({ lentoMs = 0, partidaMs = 150 }) {
  const pasta = novoTmp('t13-sim-');
  const registro = join(pasta, 'git.jsonl');
  writeFileSync(registro, '');
  const pre = join(pasta, 'pre.mjs');
  writeFileSync(pre, `import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { appendFileSync } from 'node:fs';
const base = Date.now();
let agora = base;
Date.now = () => agora;
Object.defineProperty(performance, 'timeOrigin', { value: base - ${partidaMs} });
for (const nome of ['spawnSync', 'execFileSync']) {
  const real = cp[nome];
  cp[nome] = (cmd, args, o) => {
    if (cmd !== 'git') return real(cmd, args, o);
    const prazo = o?.timeout ?? null;
    const estoura = prazo !== null && ${lentoMs} > prazo;
    agora += estoura ? prazo : ${lentoMs};
    appendFileSync(${JSON.stringify(registro)}, JSON.stringify({ args: args.join(' '), prazo, gasto: agora - base + ${partidaMs} }) + '\\n');
    if (!estoura) return real(cmd, args, o);
    const error = Object.assign(new Error('prazo'), { code: 'ETIMEDOUT' });
    if (nome === 'execFileSync') throw error;
    return { error, status: null, signal: 'SIGTERM', stdout: '', stderr: '' };
  };
}
syncBuiltinESMExports();
`);
  return { extra: { NODE_OPTIONS: `--import=${pathToFileURL(pre).href}` }, lidas: () => readFileSync(registro, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}
const novoRegistro = () => { const f = join(novoTmp('t13-reg-'), 'chamadas.txt'); writeFileSync(f, ''); return f; };
const chamadas = (f) => readFileSync(f, 'utf8').split('\n').filter((l) => l !== '');

// ───────────────────────────────────────────────────────────────────────────── Stop e relógio: o plano do checkout da entrega

describe('Stop e relógio acham o plano do checkout da entrega', () => {
  test('relogio-e-stop-acham-o-plano: o Stop com o plano só em B decide pelo plano de B, não fica mudo', () => {
    const c = cena({ plano: 'sec' });
    const r = stop(c);
    assert.equal(r.rc, 0, r.stderr);
    assert.equal(r.json?.decision, 'block', r.stdout);
    assert.match(r.json.reason, /despache TB2 \(implementador\)/);
    assert.doesNotMatch(r.json.reason, /TR2/);
  });

  test('relogio-e-stop-acham-o-plano: o relógio com o plano só em B fala da task de B', () => {
    const c = cena({ plano: 'sec' });
    const r = relogio(c);
    assert.equal(r.rc, 0, r.stderr);
    assert.equal(r.json.fala, true);
    assert.equal(r.json.abrir, true);
    assert.match(r.json.linhas[0], /despachar TB2/);
  });

  test('relogio-e-stop-acham-o-plano: a branch sem entrega não tem onde ler: o relógio cala sem erro e o Stop fica mudo', () => {
    const c = cena({ plano: 'sec' });
    g(c.b, 'checkout', '-q', '-b', 'trabalho-sem-id');
    const r = relogio(c);
    assert.equal(r.rc, 0, r.stderr);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.fala, false);
    mudo(stop(c));
  });

  test('relogio-e-stop-acham-o-plano: sem plano em lugar nenhum os dois seguem calados (a regra de sempre)', () => {
    const c = cena({ plano: 'nenhum' });
    mudo(stop(c));
    const r = relogio(c);
    assert.equal(r.json.fala, false);
    assert.equal(r.json.abrir, false);
  });

  test('stop-diz-a-mesma-acao-do-proxima: sessão em B, plano na raiz (a cena em que o proxima responde hoje), T1 em voo ⇒ as duas dizem despachar TR2', () => {
    const c = cena({ plano: 'raiz' });
    const p = proxima(c);
    assert.equal(p.rc, 0);
    assert.equal(p.j.acao.tipo, 'despachar');
    assert.deepEqual(p.j.acao.itens.map((i) => i.task), ['TR2']);
    const r = stop(c);
    assert.equal(r.json?.decision, 'block', r.stdout);
    assert.match(r.json.reason, /despache TR2 \(implementador\)/, 'a mesma task que o proxima dá');
    assert.doesNotMatch(r.json.reason, /T1 /, 'a T1 já está em voo no diário da raiz: o Stop não a oferece de novo');
  });

  test('stop-diz-a-mesma-acao-do-proxima: com o plano só em B o Stop também lê o diário da raiz (T1 em voo, só TB2 é oferecida)', () => {
    const c = cena({ plano: 'sec' });
    const r = stop(c);
    assert.match(r.json.reason, /despache TB2 \(implementador\)\.$/, 'só a TB2: a T1 em voo no diário da raiz não volta');
  });

  test('stop-diz-a-mesma-acao-do-proxima: com a T1 livre no diário da raiz o Stop oferece a T1, e uma cópia do diário em B (T1 em voo) nunca é lida', () => {
    const livre = stop(cena({ plano: 'sec', emVoo: false }));
    assert.match(livre.json.reason, /despache T1 \(implementador\)/);
    const c = cena({ plano: 'sec', emVoo: false });
    const ev = { ts: '2026-01-02T00:00:00.000Z', autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: 'task.iniciada', dados: { task: 'T1', papel: 'implementador', dono: DONA_S9 } };
    assert.equal(diario.append(c.pastaB, 'loop', ev).ok, true);
    assert.equal(stop(c).json.reason, livre.json.reason, 'o diário vale o da raiz principal: a cópia em B não muda a ação');
  });

  test('entrega-encerrada-na-raiz-nao-conta-como-em-andamento: entrega.encerrada só no diário da raiz ⇒ o Stop no secundário fica mudo e entregaPublicada diz true', () => {
    const c = cena({ plano: 'sec', eventos: [['entrega.encerrada', { entrega: 'GM-10', pr: 5, via: 'head', mergeado_em: '2026-01-01T00:00:00.000Z' }]] });
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), true, 'a raiz da sessão (B) lê o diário da raiz principal');
    mudo(stop(c));
    assert.equal(relogio(c).json.fala, false, 'o relógio também não fala de entrega encerrada');
  });

  test('entrega-encerrada-na-raiz-nao-conta-como-em-andamento: o cartão no secundário não grava a entrega encerrada em B (o início vai a _sem-id)', () => {
    const c = cena({ plano: 'sec', eventos: [['entrega.encerrada', { entrega: 'GM-10', pr: 5, via: 'head', mergeado_em: '2026-01-01T00:00:00.000Z' }]] });
    const r = cartao(c, { origem: 'startup' });
    assert.equal(r.rc, 0, r.stderr);
    assert.deepEqual(tiposEm(c.pastaB, 'sessao.inicio'), [], 'nada na pasta da entrega de B');
    assert.equal(tiposEm(c.pastaPrincipal, 'sessao.inicio').length, 0, 'nem na pasta da entrega da raiz: a entrega está encerrada');
    assert.equal(tiposEm(c.sem, 'sessao.inicio').length, 1, 'o sessao.inicio da entrega encerrada vai a _sem-id da raiz principal');
    assert.equal(tiposEm(join(c.b, '.harness', 'entregas', '_sem-id'), 'guarda.heartbeat').length, 1, 'e o heartbeat, a _sem-id da árvore de B');
    assert.equal(tiposEm(c.sem, 'guarda.heartbeat').length, 0);
  });
});

describe('guarda: a entrega de B não é dada por publicada', () => {
  /** O PR da spec já mesclado (a 1ª fase de uma entrega de 2 PRs) e a spec medida: sem plano aberto isto publica a entrega. */
  const PR_DA_SPEC = [
    ['fato.medido', { chave: 'spec', fonte: 'arquivo', valor: { caminho: 'docs/spec.md', sha256: H, secoes: 1 } }],
    ['fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', via: 'head', base: 'main', branch: 'enabler/GM-10-b', mergeado_em: '2026-01-01T00:00:00.000Z' } }],
  ];

  test('guarda-nao-da-b-por-publicada: PR da spec mesclado e task aberta no plano do secundário ⇒ entregaPublicada é falso (e a gravação do CLI não é recusada por publicada)', () => {
    const c = cena({ plano: 'sec', emVoo: false, eventos: PR_DA_SPEC });
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false, 'raiz da sessão: B');
    assert.equal(entregaPublicada(c.principal, 'GM-10', 'S1'), false, 'raiz principal (o CLI)');
    const r = c.amb.cli(['parar', 'teste'], { cwd: c.b });
    assert.notEqual(r.j?.erro, 'entrega_publicada', 'o comando de gravação não é recusado como se a entrega estivesse publicada');
  });

  test('guarda-nao-da-b-por-publicada: sem o plano em lugar nenhum a mesma entrega é dada por publicada (o controle: são os fatos que publicam)', () => {
    const c = cena({ plano: 'nenhum', emVoo: false, eventos: PR_DA_SPEC });
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), true);
    assert.equal(entregaPublicada(c.principal, 'GM-10', 'S1'), true);
  });

  test('guarda-nao-da-b-por-publicada: com as tasks do plano de B já integradas a entrega é publicada (o plano de B vale nos dois sentidos)', () => {
    const c = cena({ plano: 'sec', emVoo: false, eventos: [...PR_DA_SPEC, ...INTEGRADA('T1'), ...INTEGRADA('TB2')] });
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), true);
    const aberta = cena({ plano: 'sec', emVoo: false, eventos: [...PR_DA_SPEC, ...INTEGRADA('T1')] });
    assert.equal(entregaPublicada(aberta.b, 'GM-10', 'S1'), false, 'com a TB2 ainda aberta a mesma entrega não é publicada');
  });

  test('guarda-nao-da-b-por-publicada: plano nos dois ⇒ task aberta em qualquer um deles impede a publicada (emenda 11); com as dos dois integradas ela é publicada', () => {
    const de = (...ids) => entregaPublicada(cena({ plano: 'ambos', emVoo: false, eventos: [...PR_DA_SPEC, ...ids.flatMap(INTEGRADA)] }).b, 'GM-10', 'S1');
    assert.equal(de('T1', 'TR2'), false, 'o plano da raiz está todo integrado e o de B ainda tem a TB2 aberta');
    assert.equal(de('T1', 'TB2'), false, 'e com a TR2 aberta na raiz também não');
    assert.equal(de('T1', 'TR2', 'TB2'), true);
  });

  const FORMA_PERGUNTA = { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Qual regra?', header: 'sem motivo', options: [{ label: 'a', description: 'a' }, { label: 'b', description: 'b' }], multiSelect: false }] }, permission_mode: 'default', session_id: 'S1' };
  const hook = (c, entrada) => rodarBruto(JSON.stringify({ cwd: c.b, ...entrada }), { cwd: c.b, repo: c.b });

  test('pergunta-sem-motivo-nega-com-plano-so-no-secundario: AskUserQuestion sem motivo, loop só no plano de B ⇒ deny', () => {
    const c = cena({ plano: 'sec', emVoo: false });
    const r = hook(c, FORMA_PERGUNTA);
    assert.equal(r.decisao, 'deny', `${r.stdout} ${r.stderr}`);
    assert.match(r.motivo, /REQ-REG-5/);
  });

  test('pergunta-sem-motivo-nega-com-plano-so-no-secundario: sem plano em lugar nenhum a pergunta passa (a regra de sempre) e plano na raiz nega como hoje', () => {
    assert.notEqual(hook(cena({ plano: 'nenhum', emVoo: false }), FORMA_PERGUNTA).decisao, 'deny');
    assert.equal(hook(cena({ plano: 'raiz', emVoo: false }), FORMA_PERGUNTA).decisao, 'deny');
  });

  test('marca-do-dono-grava-com-plano-so-no-secundario: o prompt do dono grava 1 dono.prompt no diário da raiz principal e nada na árvore de B', () => {
    const c = cena({ plano: 'sec', emVoo: false });
    const r = hook(c, { hook_event_name: 'UserPromptSubmit', prompt: 'oi, tudo bem?', session_id: 'S1' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(tiposEm(c.pastaPrincipal, 'dono.prompt').length, 1, `${r.stdout} ${r.stderr}`);
    assert.deepEqual(eventosEm(c.pastaB).filter((e) => e.tipo === 'dono.prompt'), []);
  });

  test('marca-do-dono-grava-com-plano-so-no-secundario: sem plano em lugar nenhum a marca não é gravada', () => {
    const c = cena({ plano: 'nenhum', emVoo: false });
    hook(c, { hook_event_name: 'UserPromptSubmit', prompt: 'oi, tudo bem?', session_id: 'S1' });
    assert.equal(tiposEm(c.pastaPrincipal, 'dono.prompt').length, 0);
  });
});

// ───────────────────────────────────────────────────────────────────────────── cartão: o pouso e o sessao.inicio

describe('cartão de início no secundário', () => {
  const POUSO = [['sessao.pouso', { percent: null, x: 50 }]];

  test('cartao-diz-o-pouso-do-secundario: pouso no diário da raiz principal e /clear no secundário ⇒ o cartão diz "em pouso"', () => {
    const c = cena({ plano: 'raiz', emVoo: false, eventos: POUSO });
    const r = cartao(c, { origem: 'startup' });
    assert.equal(r.rc, 0, r.stderr);
    assert.match(r.json.hookSpecificOutput.additionalContext, /Loop da entrega GM-10 em pouso: rode loop\.mjs proxima/);
  });

  test('clear-no-secundario-fecha-o-pouso: pouso com percent nulo e clear no secundário ⇒ o proxima e o Stop passam a despachar', () => {
    const c = cena({ plano: 'raiz', emVoo: false, eventos: POUSO });
    assert.equal(proxima(c).j.acao.tipo, 'esperar', 'antes do /clear o proxima espera o pouso');
    assert.equal(proxima(c).j.acao.motivo, 'pouso_pendente');
    const antes = stop(c);
    assert.doesNotMatch(antes.json?.reason ?? '', /despache/, 'e o Stop não manda despachar');
    const r = cartao(c, { origem: 'clear' });
    assert.equal(r.rc, 0, r.stderr);
    assert.equal(tiposEm(c.pastaPrincipal, 'sessao.inicio').length, 1, 'o sessao.inicio de origem clear está no diário da raiz principal');
    assert.equal(proxima(c).j.acao.tipo, 'despachar', 'o /clear fechou o pouso');
    assert.match(stop(c).json.reason, /despache/);
  });

  test('heartbeat-fica-na-arvore-da-sessao: o guarda.heartbeat e o marcador ficam em B; só o sessao.inicio vai à raiz principal', () => {
    const c = cena({ plano: 'raiz', emVoo: false });
    const r = cartao(c, { origem: 'clear' });
    assert.equal(r.rc, 0, r.stderr);
    assert.equal(tiposEm(c.pastaB, 'guarda.heartbeat').length, 1, 'o heartbeat está na árvore de B');
    assert.equal(tiposEm(c.pastaPrincipal, 'guarda.heartbeat').length, 0, 'e não na raiz principal');
    assert.equal(tiposEm(c.pastaB, 'sessao.inicio').length, 0, 'o sessao.inicio não ficou em B');
    const marcador = readdirSync(join(c.b, '.harness')).filter((n) => /heartbeat|marcador/i.test(n));
    assert.ok(marcador.length > 0, `o marcador do heartbeat fica na árvore de B (${readdirSync(join(c.b, '.harness')).join(',')})`);
    assert.equal(readdirSync(join(c.principal, '.harness')).filter((n) => /heartbeat|marcador/i.test(n)).length, 0, 'e não na raiz principal');
  });

  test('cartao-nao-grava-pelo-link-da-raiz-principal: .harness/entregas da raiz principal que é link ⇒ nada lido nem gravado (nem no alvo do link) e a falha dita', () => {
    const c = cena({ plano: 'raiz', emVoo: false });
    const alvo = join(novoTmp('t13-alvo-'), 'entregas');
    cpSync(join(c.principal, '.harness', 'entregas'), alvo, { recursive: true });
    rmSync(join(c.principal, '.harness', 'entregas'), { recursive: true, force: true });
    symlinkSync(alvo, join(c.principal, '.harness', 'entregas'));
    const r = cartao(c, { origem: 'clear' });
    assert.equal(r.rc, 0, r.stderr);
    assert.match(r.stderr, /diário em caminho com symlink/);
    assert.deepEqual(tiposEm(join(alvo, 'GM-10'), 'sessao.inicio'), [], 'nada no alvo do link');
    assert.deepEqual(tiposEm(c.pastaB, 'guarda.heartbeat'), [], 'e o hook não grava nada quando o caminho tem link');
  });

  test('cartao-sem-a-entrega-na-raiz: a raiz principal sem a pasta da entrega ⇒ o sessao.inicio fica na árvore da sessão, como hoje', () => {
    const c = cena({ plano: 'sec', emVoo: false, pastaNaRaiz: false });
    const r = cartao(c, { origem: 'clear' });
    assert.equal(r.rc, 0, r.stderr);
    assert.equal(tiposEm(c.pastaB, 'sessao.inicio').length, 1, 'em B');
    assert.equal(existsSync(c.pastaPrincipal), false, 'a raiz principal não ganhou a pasta da entrega');
  });
});

// ───────────────────────────────────────────────────────────────────────────── custo do subagent

/** O custo do subagent: HOME com `~/.claude/projects` e 1 transcript; `rodar(extra, script, projeto)` roda o hook de `SubagentStop` na cena. */
function cenaDeCusto({ plano = 'sec', pastaNaRaiz = true } = {}) {
    const c = cena({ plano, emVoo: false, pastaNaRaiz });
    const home = realpathSync(mkdtempSync(join(tmpdir(), 't13-home-')));
    mkdirSync(join(home, '.claude', 'projects', 'p'), { recursive: true });
    const transcript = join(home, '.claude', 'projects', 'p', 'agent-a1.jsonl');
    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'x' }], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } })}\n`);
    const rodar = (extra = {}, script = USO, projeto = c.b) => {
      const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: '', CLAUDE_PROJECT_DIR: projeto ?? '', ...extra };
      return spawnSync(process.execPath, [script], { cwd: c.b, input: JSON.stringify({ session_id: 'S1', cwd: c.b, hook_event_name: 'SubagentStop', agent_id: 'a1', agent_type: 'gabarito-implementador', agent_transcript_path: transcript }), encoding: 'utf8', env });
    };
    return { c, rodar };
}

describe('custo do subagent', () => {
  test('custo-do-subagent-vai-ao-diario-da-raiz: plano em B, custo no diário da raiz principal e nada em B', () => {
    const { c, rodar } = cenaDeCusto();
    const r = rodar();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '');
    assert.equal(tiposEm(c.pastaPrincipal, 'custo.medicao').length, 1, 'na raiz principal');
    assert.deepEqual(tiposEm(c.pastaB, 'custo.medicao'), [], 'e não em B');
  });

  test('custo-do-subagent-vai-ao-diario-da-raiz: a raiz principal sem a pasta da entrega ⇒ o custo fica na pasta de B (como hoje) e a pasta da raiz não nasce', () => {
    const { c, rodar } = cenaDeCusto({ pastaNaRaiz: false });
    assert.equal(rodar().status, 0);
    assert.equal(existsSync(c.pastaPrincipal), false);
    assert.equal(tiposEm(c.pastaB, 'custo.medicao').length, 1);
  });

  test('custo-do-subagent-vai-ao-diario-da-raiz: sem a pasta da entrega em lugar nenhum nada se grava e nada nasce (sem .harness/entregas na sessão)', () => {
    const { c, rodar } = cenaDeCusto({ plano: 'nenhum', pastaNaRaiz: false });
    assert.equal(rodar().status, 0);
    assert.equal(existsSync(c.pastaPrincipal), false);
    assert.equal(existsSync(c.pastaB), false);
  });

  test('custo-do-subagent-vai-ao-diario-da-raiz: a branch sem entrega segue em _sem-id da raiz da sessão (nada muda para quem não tem entrega)', () => {
    const { c, rodar } = cenaDeCusto();
    g(c.b, 'checkout', '-q', '-b', 'trabalho-sem-id');
    mkdirSync(join(c.b, '.harness', 'entregas', '_sem-id'), { recursive: true });
    assert.equal(rodar().status, 0);
    assert.equal(tiposEm(join(c.b, '.harness', 'entregas', '_sem-id'), 'custo.medicao').length, 1);
    assert.deepEqual(tiposEm(c.pastaPrincipal, 'custo.medicao'), []);
  });

  test('projeto-dir-ausente-sai-0: sem CLAUDE_PROJECT_DIR o cwd do hook (B) acha a mesma pasta e sai 0', () => {
    const { c, rodar } = cenaDeCusto();
    const r = rodar({}, USO, null);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(tiposEm(c.pastaPrincipal, 'custo.medicao').length, 1);
  });
});

// ───────────────────────────────────────────────────────────────────────────── a tabela script × estado: o diário

const EV_T1_EM_VOO = { ts: '2026-01-02T00:00:00.000Z', autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: 'task.iniciada', dados: { task: 'T1', papel: 'implementador', dono: DONA_S9 } };
const FORMA_PERGUNTA = { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Qual regra?', header: 'sem motivo', options: [{ label: 'a', description: 'a' }, { label: 'b', description: 'b' }], multiSelect: false }] }, permission_mode: 'default', session_id: 'S1' };
const hookDaGuarda = (c, entrada) => rodarBruto(JSON.stringify({ cwd: c.b, ...entrada }), { cwd: c.b, repo: c.b });
const PROMPT_DO_DONO = { hook_event_name: 'UserPromptSubmit', prompt: 'oi, tudo bem?', session_id: 'S1' };

describe('diário ausente na raiz principal: vale o da sessão, como hoje', () => {
  test('stop-sem-a-pasta-na-raiz-le-o-diario-da-sessao: sem a pasta da entrega na raiz o Stop lê o diário que está em B', () => {
    const c = cena({ plano: 'sec', emVoo: false, pastaNaRaiz: false });
    assert.equal(diario.append(c.pastaB, 'loop', EV_T1_EM_VOO).ok, true);
    const r = stop(c);
    assert.match(r.json.reason, /despache TB2 \(implementador\)\.$/, 'a T1 em voo no diário de B não volta');
    assert.equal(existsSync(c.pastaPrincipal), false, 'e a pasta da raiz não nasce');
  });

  test('stop-sem-a-pasta-na-raiz-le-o-diario-da-sessao: o relógio também (a T1 em voo no diário de B, dona morta, e ele fala da TB2)', () => {
    const c = cena({ plano: 'sec', emVoo: false, pastaNaRaiz: false });
    assert.equal(diario.append(c.pastaB, 'loop', EV_T1_EM_VOO).ok, true);
    const r = relogio(c);
    assert.equal(r.json.fala, true);
    assert.match(r.json.linhas[0], /despachar TB2/);
  });

  test('stop-sem-a-pasta-na-raiz-le-o-diario-da-sessao: a guarda dá a entrega por publicada pelo diário de B quando a raiz não tem a pasta', () => {
    const c = cena({ plano: 'sec', emVoo: false, pastaNaRaiz: false });
    assert.equal(diario.append(c.pastaB, 'loop', { ...EV_T1_EM_VOO, tipo: 'entrega.encerrada', dados: { entrega: 'GM-10', pr: 5, via: 'head', mergeado_em: '2026-01-01T00:00:00.000Z' } }).ok, true);
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), true);
    mudo(stop(c));
  });
});

describe('plano só na raiz e nos dois: o resto da tabela', () => {
  test('relogio-e-stop-acham-o-plano: com o plano só na raiz o relógio fala da TR2 e a marca do dono e a publicada leem a raiz', () => {
    const c = cena({ plano: 'raiz' });
    const r = relogio(c);
    assert.match(r.json.linhas?.[0] ?? '', /despachar TR2/);
    hookDaGuarda(c, PROMPT_DO_DONO);
    assert.equal(tiposEm(c.pastaPrincipal, 'dono.prompt').length, 1);
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false);
  });

  test('stop-e-relogio-mostram-o-aviso-do-plano: plano nos dois com a mesma data ⇒ vale o da raiz e o aviso do dirDoPlano sai no Stop e nas linhas do relógio', () => {
    const c = cena({ plano: 'ambos' });
    const r = stop(c);
    assert.match(r.json.reason, /despache TR2/);
    assert.match(r.json.systemMessage, /plano lido: o de .*difere/);
    const rl = relogio(c);
    assert.match(rl.json.linhas.at(-1), /plano lido: o de .*difere/);
  });

  test('stop-e-relogio-mostram-o-aviso-do-plano: 2 checkouts da entrega ⇒ lê a raiz e o aviso diz quais', () => {
    const c = cena({ plano: 'raiz' });
    const d = join(novoTmp('t13-d-'), 'd');
    g(c.principal, 'worktree', 'add', '-q', '-b', 'enabler/GM-10-c', d);
    const r = stop(c);
    assert.match(r.json.reason, /despache TR2/);
    assert.match(r.json.systemMessage, /está em 2 checkouts/);
    assert.match(relogio(c).json.linhas.at(-1), /está em 2 checkouts/);
  });
});

describe('ponteiro relativo do gitdir', () => {
  /** Troca os dois ponteiros (o `.git` de B e o `gitdir` do registro) pelo caminho relativo, como o `worktree.useRelativePaths`. */
  function relativos(c) {
    const reg = join(c.principal, '.git', 'worktrees', 'b');
    writeFileSync(join(c.b, '.git'), `gitdir: ${relative(c.b, reg)}\n`);
    writeFileSync(join(reg, 'gitdir'), `${relative(reg, join(c.b, '.git'))}\n`);
    assert.equal(g(c.b, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'enabler/GM-10-b', 'o git ainda lê B pelo ponteiro relativo');
  }

  test('gitdir-relativo-acha-o-plano-e-o-diario: o Stop, a guarda e o cartão, com o plano só em B e o diário na raiz', () => {
    const c = cena({ plano: 'sec' });
    relativos(c);
    assert.match(stop(c).json?.reason ?? '', /despache TB2 \(implementador\)\.$/, 'o Stop acha o plano de B e o diário da raiz (T1 em voo)');
    assert.equal(hookDaGuarda(c, FORMA_PERGUNTA).decisao, 'deny', 'a pergunta acha o plano de B');
    hookDaGuarda(c, PROMPT_DO_DONO);
    assert.equal(tiposEm(c.pastaPrincipal, 'dono.prompt').length, 1, 'a marca vai à raiz principal');
    assert.equal(cartao(c, { origem: 'clear' }).rc, 0);
    assert.equal(tiposEm(c.pastaPrincipal, 'sessao.inicio').length, 1, 'o início vai à raiz principal');
    assert.equal(tiposEm(c.pastaB, 'guarda.heartbeat').length, 1);
  });

  test('gitdir-relativo-acha-o-plano-e-o-diario: o registro lido de fora (a raiz principal, sem a sessão de B como candidata) acha o checkout pelo ponteiro relativo', () => {
    const c = cena({ plano: 'sec', emVoo: false });
    relativos(c);
    const pa = dirDoPlanoPorArquivo(c.principal, 'GM-10');
    assert.equal(pa.secundarios, 1);
    assert.equal(realpathSync(pa.dir), realpathSync(c.pastaB));
  });

  test('gitdir-relativo-acha-o-plano-e-o-diario: a publicada (encerrada só na raiz) e o relógio', () => {
    const c = cena({ plano: 'sec', emVoo: false, eventos: [['entrega.encerrada', { entrega: 'GM-10', pr: 5, via: 'head', mergeado_em: '2026-01-01T00:00:00.000Z' }]] });
    relativos(c);
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), true);
    mudo(stop(c));
    assert.equal(relogio(c).json.fala, false);
  });

  test('gitdir-relativo-acha-o-plano-e-o-diario: o custo do subagent vai à raiz principal', () => {
    const { c, rodar } = cenaDeCusto();
    relativos(c);
    assert.equal(rodar().status, 0);
    assert.equal(tiposEm(c.pastaPrincipal, 'custo.medicao').length, 1);
    assert.deepEqual(tiposEm(c.pastaB, 'custo.medicao'), []);
  });
});

describe('o que não se lê nunca libera', () => {
  const sobRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  /** Uma 2ª worktree registrada (C, de outra entrega) cujo `HEAD` do registro não abre: o registro do git deixa de ser legível. */
  function comRegistroIlegivel(c) {
    const pasta = join(novoTmp('t13-c-'), 'c');
    g(c.principal, 'worktree', 'add', '-q', '-b', 'enabler/GM-99-c', pasta);
    const head = join(c.principal, '.git', 'worktrees', 'c', 'HEAD');
    chmodSync(head, 0o000);
    return () => chmodSync(head, 0o644);
  }

  test('registro-ilegivel-nunca-libera: o Stop diz que o checkout não se leu e não decide', { skip: sobRoot }, () => {
    const c = cena({ plano: 'sec' });
    const volta = comRegistroIlegivel(c);
    try {
      const r = stop(c);
      assert.equal(r.rc, 0, r.stderr);
      assert.equal(r.json?.decision, undefined, 'nunca block');
      assert.match(r.json?.systemMessage ?? '', /não se leu/);
      assert.match(r.json.systemMessage, /nada decidido/);
    } finally { volta(); }
  });

  test('registro-ilegivel-nunca-libera: o relógio falha com a causa (rc 1), a publicada diz false e a pergunta passa avisando', { skip: sobRoot }, () => {
    const c = cena({ plano: 'sec', emVoo: false });
    const volta = comRegistroIlegivel(c);
    try {
      const r = relogio(c);
      assert.equal(r.rc, 1);
      assert.equal(r.json.ok, false);
      assert.match(r.json.erro, /não se leu/);
      assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false);
      const p = hookDaGuarda(c, FORMA_PERGUNTA);
      assert.notEqual(p.decisao, 'deny');
      assert.match(p.systemMessage, /diário ilegível/);
      const m = hookDaGuarda(c, PROMPT_DO_DONO);
      assert.match(m.stderr, /checkout da entrega não se leu/);
      assert.equal(tiposEm(c.pastaPrincipal, 'dono.prompt').length, 0);
    } finally { volta(); }
  });

  test('ponteiro-ilegivel-nunca-libera: commondir que não abre ⇒ raizDoDiario diz ilegível e a publicada diz false', () => {
    const raiz = novoTmp('t13-ptr-');
    const gitdir = join(raiz, 'gd');
    mkdirSync(join(gitdir, 'commondir'), { recursive: true }); // abrir uma pasta como arquivo dá EISDIR, não ENOENT
    writeFileSync(join(raiz, '.git'), `gitdir: ${gitdir}\n`);
    assert.equal(raizDoDiario(raiz, 'GM-10').ilegivel, true);
    assert.equal(entregaPublicada(raiz, 'GM-10', 'S1'), false);
  });

  test('ponteiro-ilegivel-nunca-libera: sem commondir (ENOENT) é só "não é worktree": o diário é o da raiz, sem ilegível', () => {
    const raiz = novoTmp('t13-ptr-');
    const gitdir = join(raiz, 'gd');
    mkdirSync(gitdir, { recursive: true });
    writeFileSync(join(raiz, '.git'), `gitdir: ${gitdir}\n`);
    const r = raizDoDiario(raiz, 'GM-10');
    assert.equal(r.ilegivel, false);
    assert.equal(r.raiz, raiz);
  });

  test('plano-que-existe-e-nao-abre-conta-como-existente: a pergunta sem motivo segue negada (plano.json sem permissão na raiz)', { skip: sobRoot }, () => {
    const c = cena({ plano: 'raiz', emVoo: false });
    const plano = join(c.pastaPrincipal, 'plano.json');
    chmodSync(plano, 0o000);
    try {
      assert.equal(hookDaGuarda(c, FORMA_PERGUNTA).decisao, 'deny');
    } finally { chmodSync(plano, 0o644); }
  });
});

describe('o que conta como checkout da entrega', () => {
  test('outra-entrega-nao-conta-como-checkout: um checkout de OUTRA entrega não faz da B um de 2 (o plano só em B segue achado, sem aviso)', () => {
    const c = cena({ plano: 'sec' });
    g(c.principal, 'worktree', 'add', '-q', '-b', 'enabler/GM-99-c', join(novoTmp('t13-o-'), 'o'));
    const r = stop(c);
    assert.match(r.json?.reason ?? '', /despache TB2/);
    assert.doesNotMatch(r.json.systemMessage ?? '', /está em 2 checkouts/);
    assert.equal(hookDaGuarda(c, FORMA_PERGUNTA).decisao, 'deny');
  });

  test('worktree-de-task-nao-conta-como-checkout: a worktree da task (wt/GM-10-T1, a de toda entrega em curso) não faz da B um de 2', () => {
    const c = cena({ plano: 'sec' });
    mkdirSync(join(c.principal, '.harness', 'worktrees', 'GM-10'), { recursive: true });
    g(c.principal, 'worktree', 'add', '-q', '-b', 'wt/GM-10-T1', join(c.principal, '.harness', 'worktrees', 'GM-10', 'T1'));
    assert.match(stop(c).json?.reason ?? '', /despache TB2/);
    assert.equal(hookDaGuarda(c, FORMA_PERGUNTA).decisao, 'deny');
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false);
  });

  test('checkout-apagado-nao-conta: a pasta de um 2º checkout da entrega que sumiu não o faz contar (o plano só em B segue achado)', () => {
    const c = cena({ plano: 'sec' });
    const apagado = join(novoTmp('t13-x-'), 'x');
    g(c.principal, 'worktree', 'add', '-q', '-b', 'enabler/GM-10-x', apagado);
    rmSync(apagado, { recursive: true, force: true });
    assert.match(stop(c).json?.reason ?? '', /despache TB2/);
    assert.equal(hookDaGuarda(c, FORMA_PERGUNTA).decisao, 'deny');
  });

  test('registro-ilegivel-nunca-libera: um HEAD de registro acima do teto de leitura conta como ilegível (limite de tamanho antes do regex)', () => {
    const c = cena({ plano: 'sec' });
    const pasta = join(novoTmp('t13-g-'), 'g');
    g(c.principal, 'worktree', 'add', '-q', '-b', 'enabler/GM-99-g', pasta);
    writeFileSync(join(c.principal, '.git', 'worktrees', 'g', 'HEAD'), `ref: refs/heads/enabler/GM-99-g\n${'x'.repeat(5000)}\n`);
    assert.match(stop(c).json?.systemMessage ?? '', /não se leu/);
  });

  test('registro-ilegivel-so-pesa-sem-plano-na-raiz: com o plano na raiz o registro que não abre não muda nada (o Stop decide pela raiz)', { skip: typeof process.getuid === 'function' && process.getuid() === 0 }, () => {
    const c = cena({ plano: 'raiz' });
    const pasta = join(novoTmp('t13-c-'), 'c');
    g(c.principal, 'worktree', 'add', '-q', '-b', 'enabler/GM-99-c', pasta);
    const head = join(c.principal, '.git', 'worktrees', 'c', 'HEAD');
    chmodSync(head, 0o000);
    try {
      assert.match(stop(c).json?.reason ?? '', /despache TR2/);
      assert.equal(hookDaGuarda(c, FORMA_PERGUNTA).decisao, 'deny');
    } finally { chmodSync(head, 0o644); }
  });

  test('contenda-serial-com-lida-na-raiz-principal: a task de B que espera a T5 da GM-20 é liberada pelo diário DELA na raiz principal (T5 integrada) e segurada quando a T5 está em voo', () => {
    const rodar = (eventosDaOutra) => {
      const c = cena({ plano: 'sec' }); // a T1 está em voo: só a TB2 poderia ser oferecida
      writeFileSync(join(c.pastaB, 'plano.json'), JSON.stringify({ entrega: 'GM-10', tasks: [T('T1'), { ...T('TB2'), serial_com: ['GM-20:T5'] }] }));
      const outra = join(c.principal, '.harness', 'entregas', 'GM-20');
      mkdirSync(outra, { recursive: true });
      eventosDaOutra.forEach(([tipo, dados], i) => {
        const r = diario.append(outra, 'loop', { ts: new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados });
        assert.equal(r.ok, true, JSON.stringify(r));
      });
      return stop(c).json?.reason ?? '';
    };
    const integrada = rodar(INTEGRADA('T5'));
    assert.match(integrada, /despache .*TB2/, 'a T5 está integrada no diário da GM-20 (raiz principal): a TB2 sai da contenda');
    const emVoo = rodar([['task.iniciada', { task: 'T5', papel: 'implementador', dono: DONA_S9 }]]);
    assert.doesNotMatch(emVoo, /despache/, 'com a T5 em voo na raiz principal a TB2 espera e o Stop não manda despachar nada');
  });

  test('contenda-serial-com-lida-na-raiz-principal: o relógio também (a TB2 só abre turno com a T5 integrada na raiz principal)', () => {
    const rodar = (eventosDaOutra) => {
      const c = cena({ plano: 'sec' });
      writeFileSync(join(c.pastaB, 'plano.json'), JSON.stringify({ entrega: 'GM-10', tasks: [T('T1'), { ...T('TB2'), serial_com: ['GM-20:T5'] }] }));
      const outra = join(c.principal, '.harness', 'entregas', 'GM-20');
      mkdirSync(outra, { recursive: true });
      eventosDaOutra.forEach(([tipo, dados], i) => {
        assert.equal(diario.append(outra, 'loop', { ts: new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados }).ok, true);
      });
      return relogio(c).json;
    };
    assert.equal(rodar(INTEGRADA('T5')).abrir, true, 'T5 integrada: a TB2 está livre e o relógio abre');
    assert.equal(rodar([['task.iniciada', { task: 'T5', papel: 'implementador', dono: DONA_S9 }]]).abrir, false, 'T5 em voo na raiz principal: a TB2 espera');
  });

  test('diario-da-raiz-sem-permissao-nunca-libera: a pasta de entregas da raiz principal que não abre ⇒ o Stop não decide, o cartão diz a causa e o custo não grava', { skip: typeof process.getuid === 'function' && process.getuid() === 0 }, () => {
    const { c, rodar } = cenaDeCusto();
    const entregas = join(c.principal, '.harness', 'entregas');
    chmodSync(entregas, 0o000);
    try {
      const r = stop(c);
      assert.equal(r.json?.decision, undefined);
      assert.match(r.json?.systemMessage ?? '', /não se leu/);
      const ct = cartao(c, { origem: 'clear' });
      assert.match(ct.stderr, /diário da raiz principal não conferido/);
      const u = rodar();
      assert.equal(u.status, 0);
      assert.match(u.stderr, /o custo não foi gravado/);
    } finally { chmodSync(entregas, 0o755); }
  });

  test('ausente-so-com-ENOENT-ou-ENOTDIR: um arquivo no lugar de .harness/entregas na raiz é ausente (ENOTDIR), não ilegível', () => {
    const c = cena({ plano: 'sec', emVoo: false });
    rmSync(join(c.principal, '.harness', 'entregas'), { recursive: true, force: true });
    writeFileSync(join(c.principal, '.harness', 'entregas'), 'arquivo no lugar da pasta');
    const r = raizDoDiario(c.b, 'GM-10');
    assert.equal(r.ilegivel, false);
    assert.equal(r.raiz, c.b, 'sem a pasta da entrega na raiz o diário é o da sessão');
  });
});

describe('registro do git e estado do módulo', () => {
  test('registro-sem-gitdir-nao-conta: uma entrada do registro sem o ponteiro gitdir não é um checkout achável e não derruba nada', () => {
    const c = cena({ plano: 'sec' });
    const falsa = join(c.principal, '.git', 'worktrees', 'zz');
    mkdirSync(falsa, { recursive: true });
    writeFileSync(join(falsa, 'HEAD'), 'ref: refs/heads/enabler/GM-10-zz\n');
    assert.match(stop(c).json?.reason ?? '', /despache TB2/);
    assert.equal(hookDaGuarda(c, FORMA_PERGUNTA).decisao, 'deny');
  });

  test('registro-ilegivel-nunca-libera: o registro .git/worktrees que não abre ⇒ sem plano na raiz o plano não se acha e a guarda diz false', { skip: typeof process.getuid === 'function' && process.getuid() === 0 }, () => {
    const c = cena({ plano: 'sec', emVoo: false });
    const registros = join(c.principal, '.git', 'worktrees');
    chmodSync(registros, 0o000);
    try {
      assert.equal(dirDoPlanoPorArquivo(c.principal, 'GM-10').registroIlegivel, true);
      assert.equal(entregaPublicada(c.principal, 'GM-10', 'S1'), false);
    } finally { chmodSync(registros, 0o755); }
  });

  test('prazo-do-git-volta-ao-padrao: depois de achar o plano pelo git (reftable com a worktree de uma task) o prazo do módulo volta aos 5 s: um worktree list de 1,6 s responde', { skip: !reftableDisponivel() }, async () => {
    const be = await import('../lib/base-entrega.mjs');
    const { ondeLerAEntrega } = await import('../scripts/stop-loop.mjs');
    const c = cena({ plano: 'sec', reftable: true, outros: [{ branch: 'wt/GM-10-T1' }] });
    const antes = process.env.PATH;
    try {
      const lido = await ondeLerAEntrega(c.b, 'GM-10', 'enabler/GM-10-b', Date.now());
      assert.equal(lido.ambiguo, false);
      assert.equal(realpathSync(lido.dirPlano), realpathSync(c.pastaB), 'o git achou o plano de B');
      be.esquecerWorktrees();
      process.env.PATH = `${gitFalso({ registro: novoRegistro(), lento: 1.6 })}:${antes}`;
      assert.equal(be.worktreesDe(c.principal).ok, true, 'o prazo voltou a 5 s: o git de 1,6 s respondeu');
    } finally { process.env.PATH = antes; be.esquecerWorktrees(); }
  });
});

describe('a leitura do registro é a pedido', () => {
  test('registro-so-a-pedido: com o plano na raiz a guarda não conta os checkouts (secundarios 0); com `completo` conta (1) e diz que o plano está nos dois', async () => {
    const c = cena({ plano: 'ambos', emVoo: false });
    assert.deepEqual([dirDoPlanoPorArquivo(c.principal, 'GM-10').secundarios, dirDoPlanoPorArquivo(c.principal, 'GM-10').nosDois], [0, false]);
    const cheio = dirDoPlanoPorArquivo(c.principal, 'GM-10', true);
    assert.deepEqual([cheio.secundarios, cheio.nosDois, cheio.dir], [1, true, c.pastaPrincipal]);
    const so = cena({ plano: 'sec', emVoo: false });
    assert.deepEqual([dirDoPlanoPorArquivo(so.principal, 'GM-10').dir, dirDoPlanoPorArquivo(so.principal, 'GM-10').secundarios], [so.pastaB, 1], 'sem plano na raiz o registro se lê sempre');
  });
});

describe('git travado, git lento e git novo', () => {
  test('git-parado-com-a-entrega-encerrada-so-na-raiz: o git que não responde à branch e a entrega encerrada só no diário da raiz principal ⇒ o Stop segue mudo (lê o diário da raiz por arquivo, sem outro git)', () => {
    const encerrada = [['entrega.encerrada', { entrega: 'GM-10', pr: 5, via: 'head', mergeado_em: '2026-01-01T00:00:00.000Z' }]];
    const dado = (eventos) => {
      const c = cena({ plano: 'sec', emVoo: false, eventos });
      const registro = novoRegistro();
      const bin = gitFalso({ registro, quebra: ['symbolic-ref'] });
      return { r: stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` } }), chamadas: chamadas(registro) };
    };
    const com = dado(encerrada);
    mudo(com.r);
    assert.equal(com.chamadas.length, 1, 'só o git que falhou: a decisão seguiu por arquivo');
    const sem = dado([]);
    assert.match(sem.r.json?.systemMessage ?? '', /o git saiu com 128/, 'sem o encerramento o Stop avisa a causa (o controle)');
  });

  // ── o plano nos dois: a data de commit decide, com o que resta dos 5 s do hook (regra da Sombra, caso 1)
  const NOVA_EM_B = { raiz: 1_700_000_000, sec: 1_700_100_000 };
  const NOVA_NA_RAIZ = { raiz: 1_700_100_000, sec: 1_700_000_000 };
  const comGit = (c, opcoes, stopOpcoes = {}) => {
    const registro = novoRegistro();
    const bin = gitFalso({ registro, ...opcoes });
    const r = stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` }, timeout: 4800, ...stopOpcoes });
    return { r, registro, chamadas: chamadas(registro).map((l) => l.replace(/\/[^ ]*/g, '<caminho>')) };
  };
  const perguntasDeData = (lista) => lista.filter((l) => /^log -1 --format=%ct -- /.test(l));

  test('data-do-plano-decide: com cada git a 0, 0,15 e 0,3 s o Stop com o plano nos dois e o de B mais novo manda despachar a TB2, como a 2.9.0, com 2 perguntas de data e nenhum worktree list', () => {
    for (const lento of [0, 0.15, 0.3]) {
      const c = cena({ plano: 'ambos', datas: NOVA_EM_B });
      const sim = simulado({ lentoMs: lento * 1000 });
      const r = stop(c, { extra: sim.extra });
      const lista = sim.lidas().map((l) => l.args);
      assert.equal(r.rc, 0, `${lento}: ${r.stderr}`);
      assert.equal(r.json?.decision, 'block', `${lento}: ${r.stdout}`);
      assert.match(r.json.reason, /despache TB2 \(implementador\)/, `${lento}: o plano mais novo é o de B`);
      assert.equal(perguntasDeData(lista).length, 2, `${lento}: 1 pergunta de data por checkout`);
      assert.equal(lista.filter((l) => /^worktree/.test(l)).length, 0, `${lento}: sem worktree list`);
      assert.equal(lista.filter((l) => /^status/.test(l)).length, 0, `${lento}: sem status`);
      assert.doesNotMatch(r.json.systemMessage ?? '', /plano lido/, `${lento}: a data decidiu, sem aviso`);
    }
  });

  test('data-do-plano-decide: o plano de B mais novo vale (git rápido)', () => {
    const { r } = comGit(cena({ plano: 'ambos', datas: NOVA_EM_B }), {});
    assert.match(r.json.reason, /despache TB2 \(implementador\)/);
    assert.doesNotMatch(r.json.reason, /TR2/);
  });

  test('data-do-plano-decide: o plano mais novo da raiz vale (a escolha não é "sempre o de B")', () => {
    const c = cena({ plano: 'ambos', datas: NOVA_NA_RAIZ });
    const { r } = comGit(c, {});
    assert.match(r.json.reason, /despache TR2 \(implementador\)/);
    assert.doesNotMatch(r.json.reason, /TB2/);
  });

  test('data-do-plano-decide: bytes iguais não pedem escolha: nenhuma pergunta de data e o plano é o mesmo', () => {
    const c = cena({ plano: 'ambos', datas: NOVA_EM_B });
    writeFileSync(join(c.pastaB, 'plano.json'), JSON.stringify(PLANO_R));
    const { r, chamadas: lista } = comGit(c, {});
    assert.match(r.json.reason, /despache TR2/);
    assert.equal(perguntasDeData(lista).length, 0, 'sem pergunta de data');
  });

  test('data-do-plano-decide: a mesma data, ou um dos planos sem commit, vale o da raiz e o aviso diz por quê', () => {
    for (const datas of [{ raiz: 1_700_000_000, sec: 1_700_000_000 }, { raiz: 1_700_000_000 }, { sec: 1_700_000_000 }]) {
      const c = cena({ plano: 'ambos', datas });
      const { r } = comGit(c, {});
      assert.match(r.json.reason, /despache TR2/, JSON.stringify(datas));
      assert.match(r.json.systemMessage, /plano lido: o de .*difere e tem a mesma data de commit \(ou nenhuma\)/, JSON.stringify(datas));
    }
  });

  test('data-do-plano-decide: a data do secundário só se pergunta depois da da raiz, e git que não responde não se repete', () => {
    const c = cena({ plano: 'ambos', datas: NOVA_EM_B });
    const { r, chamadas: lista } = comGit(c, { trava: ['log'] });
    assert.equal(r.rc, 0, `o Stop não acabou no prazo: ${r.stderr}`);
    assert.equal(r.json?.decision, 'block');
    assert.match(r.json.reason, /despache TR2/, 'sem data, o plano da raiz');
    assert.match(r.json.systemMessage, /a data de commit não se leu a tempo/);
    assert.equal(perguntasDeData(lista).length, 1, 'a 1ª pergunta estourou o prazo: a 2ª não se faz');
  });

  // [ms por git, partida em ms, prazo recebido por cada pergunta de data]: 3 chamadas até o plano; o prazo é (5000 - gasto - 1,8 x gasto - 400) / 2, e abaixo de 300 a pergunta não se faz
  const DA_PARTIDA = [[0, 150, [1500, 1500]], [300, 150, [830, 830]], [400, 150, [410, 410]], [450, 150, []], [340, 550, []], [370, 750, []], [0, 1428, [300, 300]], [0, 1429, []], [0, 2000, []]];
  for (const [lentoMs, partidaMs, prazos] of DA_PARTIDA) {
    test(`stop-prazo-desde-a-partida: git a ${lentoMs} ms e a partida atrasada em ${partidaMs} ms ⇒ ${prazos.length} perguntas de data com prazo ${prazos.join(' e ') || 'nenhum'}, nunca mais chamadas que a 2.9.0`, () => {
      const c = cena({ plano: 'ambos', datas: NOVA_EM_B });
      const sim = simulado({ lentoMs, partidaMs });
      const r = stop(c, { extra: sim.extra });
      const lidas = sim.lidas();
      assert.deepEqual(lidas.filter((l) => /^log -1 --format=%ct -- /.test(l.args)).map((l) => l.prazo), prazos);
      assert.equal(r.json?.decision, 'block', `${r.stdout} ${r.stderr}`);
      if (prazos.length > 0) assert.match(r.json.reason, /despache TB2/, 'a data decidiu: o plano mais novo é o de B');
      else {
        assert.match(r.json.reason, /despache TR2/, 'sem folga, o plano da raiz');
        assert.match(r.json.systemMessage, /plano lido: o de .*difere e a data de commit não se leu a tempo/);
      }
      assert.ok(lidas.length <= 10, `a 2.9.0 faz 10 chamadas nesta cena (medido): ${lidas.length}`);
      assert.ok(lidas.at(-1).gasto < 5000, `o git acaba dentro do limite do hook: ${lidas.at(-1).gasto} ms`);
    });
  }

  test('stop-prazo-desde-a-partida: o relógio também conta da partida: com folga a data decide (TB2), sem folga vale a raiz com o aviso', () => {
    const linhasCom = (partidaMs) => relogio(cena({ plano: 'ambos', datas: NOVA_EM_B }), { extra: simulado({ partidaMs }).extra }).json.linhas.join(' ');
    assert.match(linhasCom(150), /despachar TB2/);
    const sem = linhasCom(2000);
    assert.match(sem, /despachar TR2/);
    assert.match(sem, /a data de commit não se leu a tempo/);
  });

  test('rev-parse-uma-vez: o Stop pergunta a pasta comum do git 1 vez por processo; a resposta que falhou não se guarda e se pergunta de novo', () => {
    const vezes = (opcoes) => comGit(cena({ plano: 'sec' }), opcoes, { timeout: undefined }).chamadas.filter((l) => l === 'rev-parse --git-common-dir').length;
    assert.equal(vezes({}), 1);
    assert.equal(vezes({ quebra: ['rev-parse'] }), 4);
  });

  test('data-do-plano-decide: com o git a 0,8 s (o gasto até o plano já esgotou o hook) nenhuma pergunta de data se faz e o plano da raiz vale, com o aviso', () => {
    const c = cena({ plano: 'ambos', datas: NOVA_EM_B });
    const { r, chamadas: lista } = comGit(c, { lento: 0.8 }, { timeout: 20_000 });
    assert.equal(r.json?.decision, 'block', r.stdout);
    assert.match(r.json.reason, /despache TR2/);
    assert.match(r.json.systemMessage, /plano lido: o de .*difere e a data de commit não se leu a tempo/);
    assert.equal(perguntasDeData(lista).length, 0, 'sem prazo a pergunta não se faz');
  });

  test('data-do-plano-decide: o prazo de cada pergunta é o que resta do hook (prazoDoGit): 1,5 s no máximo, e abaixo de 300 ms a pergunta não se faz', () => {
    assert.equal(prazoDoGit(0, 2), 1500, 'o teto');
    assert.equal(prazoDoGit(0, 1), 1500, 'o teto vale para 1 pergunta também');
    assert.equal(prazoDoGit(1000, 2), 900, '(5000 - 1000 - 1800 - 400) / 2');
    assert.equal(prazoDoGit(1050, 2), 830, 'o gasto com o git a 0,3 s por chamada: cabe');
    assert.equal(prazoDoGit(1428, 2), 300, 'no mínimo exato ainda cabe');
    assert.equal(prazoDoGit(1429, 2), 0, 'abaixo do mínimo não cabe');
    assert.equal(prazoDoGit(2000, 2), 0, 'o gasto que não deixa resto');
    assert.equal(prazoDoGit(1000, 4), 450, 'o resto se divide pelas perguntas');
    assert.equal(prazoDoGit(2000, 2, { fator: 0.5, margemMs: 0 }), 1000, 'o fator e a margem entram na conta');
    assert.equal(prazoDoGit(2000, 2, { fator: 0, margemMs: 200 }), 1400, 'a margem sozinha: (5000 - 2000 - 200) / 2');
    assert.equal(prazoDoGit(3000, 2, { hookMs: 5000, fator: 0, margemMs: 0 }), 1000);
    assert.equal(prazoDoGit(3000, 2, { hookMs: 6000, fator: 0, margemMs: 0 }), 1500, 'o limite do hook entra na conta');
  });

  test('data-do-plano-decide: o relógio decide pela mesma escolha (B mais novo ⇒ TB2; raiz mais nova ⇒ TR2)', () => {
    assert.match(relogio(cena({ plano: 'ambos', datas: NOVA_EM_B })).json.linhas[0], /despachar TB2/);
    assert.match(relogio(cena({ plano: 'ambos', datas: NOVA_NA_RAIZ })).json.linhas[0], /despachar TR2/);
  });

  test('git-novo-so-quando-precisa: o plano só em B (a #112) e o plano só na raiz chamam os mesmos git do Stop de antes: nenhum worktree, log ou status', () => {
    const chamadasDe = (plano) => {
      const c = cena({ plano });
      const registro = novoRegistro();
      const bin = gitFalso({ registro });
      stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` } });
      return chamadas(registro).map((l) => l.replace(/\/[^ ]*/g, '<caminho>'));
    };
    const soB = chamadasDe('sec');
    const soRaiz = chamadasDe('raiz');
    assert.deepEqual(soB, soRaiz, 'as mesmas chamadas, na mesma ordem: o git do dirDoPlano não entrou');
    assert.equal(soB.filter((l) => /worktree|^log|^status/.test(l)).length, 0);
  });
});

describe('branch de task e módulos ausentes', () => {
  test('stop-em-worktree-de-task-segue-calado: a branch wt/ lê da própria raiz (sem plano ali), como antes', () => {
    const c = cena({ plano: 'raiz' });
    const wt = join(c.principal, '.harness', 'worktrees', 'GM-10', 'T1');
    mkdirSync(join(c.principal, '.harness', 'worktrees', 'GM-10'), { recursive: true });
    g(c.principal, 'worktree', 'add', '-q', '-b', 'wt/GM-10-T1', wt);
    mudo(stop(c, { cwd: wt, projeto: wt }));
  });

  /** Cópia de `plugins/gabarito-mestre` (só o que roda) sem o arquivo dado. */
  function copiaSem(...arquivos) {
    const dest = novoTmp('t13-copia-');
    cpSync(join(GATES, '..'), dest, { recursive: true, filter: (origem) => !origem.includes(`${join(GATES, 'test')}`) && !origem.includes('node_modules') });
    for (const a of arquivos) rmSync(join(dest, a));
    return (nome) => join(dest, 'gates', 'scripts', nome);
  }

  test('modulo-da-guarda-ausente: sem dist/guarda.js o Stop lê da raiz da sessão como antes (mudo com o plano só na raiz principal), sem exceção', () => {
    const c = cena({ plano: 'raiz' });
    const r = stop(c, { script: copiaSem('gates/dist/guarda.js')('stop-loop.mjs') });
    assert.equal(r.rc, 0);
    assert.equal(r.stderr, '');
    assert.equal(r.stdout, '', `esperava o silêncio de antes: ${r.stdout}`);
  });

  test('modulo-da-guarda-ausente: com o git parado e sem dist/guarda.js o Stop segue achando o plano no checkout da sessão (a leitura de antes) e avisa a causa', () => {
    const c = cena({ plano: 'sec', emVoo: false });
    const bin = gitFalso({ registro: novoRegistro(), quebra: ['symbolic-ref'] });
    const r = stop(c, { script: copiaSem('gates/dist/guarda.js')('stop-loop.mjs'), extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` } });
    assert.match(r.json?.systemMessage ?? '', /o git saiu com 128/);
    const semPlano = cena({ plano: 'nenhum', emVoo: false });
    mudo(stop(semPlano, { script: copiaSem('gates/dist/guarda.js')('stop-loop.mjs'), extra: { PATH: `${bin}:${FERR}:${semPlano.amb.env.PATH}` } }));
  });

  test('modulo-do-dirDoPlano-ausente: sem lib/base-entrega.mjs e com o plano só em B num repositório reftable (onde só o git acha o plano) o Stop diz a causa e não decide (nunca calado)', { skip: !reftableDisponivel() }, () => {
    const c = cena({ plano: 'sec', reftable: true, outros: [{ branch: 'wt/GM-10-T1' }] });
    const r = stop(c, { script: copiaSem('gates/lib/base-entrega.mjs')('stop-loop.mjs') });
    assert.equal(r.rc, 0);
    assert.equal(r.json?.decision, undefined);
    assert.match(r.json?.systemMessage ?? '', /a leitura do checkout da entrega falhou \(ERR_MODULE_NOT_FOUND\)/);
    assert.match(r.json.systemMessage, /nada decidido/);
  });

  test('modulo-da-guarda-ausente: o cartão sem dist/guarda.js não grava nada em lugar nenhum (sem a guarda não há onboarding: falha fechada, como antes)', () => {
    const c = cena({ plano: 'raiz', emVoo: false });
    const copia = copiaSem('gates/dist/guarda.js');
    const r = cartao(c, { origem: 'clear', script: copia('cartao-sessao.mjs'), pluginRoot: join(copia('cartao-sessao.mjs'), '..', '..', '..') });
    assert.equal(r.rc, 0);
    assert.match(r.json.hookSpecificOutput.additionalContext, /sem onboarding/);
    assert.deepEqual([tiposEm(c.pastaB, 'sessao.inicio'), tiposEm(c.pastaPrincipal, 'sessao.inicio')], [[], []]);
  });

  test('modulo-da-guarda-ausente: o custo do subagent sem dist/guarda.js não grava e diz a causa no stderr', () => {
    const { c, rodar } = cenaDeCusto();
    const copia = copiaSem('gates/dist/guarda.js');
    const r = rodar({}, copia('uso-subagent.mjs'));
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /dist\/guarda\.js não carregou/);
    assert.deepEqual([tiposEm(c.pastaPrincipal, 'custo.medicao'), tiposEm(c.pastaB, 'custo.medicao')], [[], []]);
  });
});

// ───────────────────────────────────────────────────────────────────────────── a entrega no principal: igual a hoje

// ───────────────────────────────────────────────────────────────────────────── r2: a regra da Sombra para os 2 checkouts, o reftable e o checkout movido

/** O PR da spec já mesclado (a 1ª fase de uma entrega de 2 PRs) e a spec medida: sem plano aberto isto publica a entrega. */
const PR_DA_SPEC_R2 = [
  ['fato.medido', { chave: 'spec', fonte: 'arquivo', valor: { caminho: 'docs/spec.md', sha256: H, secoes: 1 } }],
  ['fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', via: 'head', base: 'main', branch: 'enabler/GM-10-b', mergeado_em: '2026-01-01T00:00:00.000Z' } }],
];
const ENCERRADA = [['entrega.encerrada', { entrega: 'GM-10', pr: 5, via: 'head', mergeado_em: '2026-01-01T00:00:00.000Z' }]];
/** Cena de 2 checkouts da entrega (B e C), o plano só em B e a sessão em B. */
const doisCheckouts = (extra = {}) => cena({ plano: 'sec', emVoo: false, outros: [{ branch: 'enabler/GM-10-c' }], ...extra });

describe('2 ou mais checkouts da entrega e a raiz sem plano: nenhum plano se lê, todos avisam', () => {
  test('varios-sem-plano-na-raiz: o Stop avisa com a lista dos checkouts, não lê o plano de B (não manda despachar a TB2) e não bloqueia', () => {
    const c = doisCheckouts();
    const r = stop(c);
    assert.equal(r.rc, 0, r.stderr);
    assert.equal(r.json?.decision, undefined, r.stdout);
    assert.match(r.json?.systemMessage ?? '', /está em 2 checkouts/);
    assert.ok(r.json.systemMessage.includes(realpathSync(c.b)), 'a lista traz o checkout da sessão');
    assert.ok(r.json.systemMessage.includes(realpathSync(c.extras[0])), 'e o outro');
    assert.match(r.json.systemMessage, /enabler\/GM-10-b/);
    assert.match(r.json.systemMessage, /nenhum plano lido, nada decidido/);
    assert.doesNotMatch(r.stdout, /TB2|despache/);
  });

  test('varios-sem-plano-na-raiz: a pausa e o agente vivo calam o aviso, como calam o resto do Stop', () => {
    const c = doisCheckouts();
    mudo(stop(c, { entrada: { background_tasks: [{ type: 'subagent', status: 'running' }] } }));
    mkdirSync(join(c.b, '.harness'), { recursive: true });
    writeFileSync(join(c.b, '.harness', 'PAUSAR'), '');
    mudo(stop(c));
  });

  test('varios-sem-plano-na-raiz: o relógio abre o turno com a mesma lista, uma vez (a ficha segura a volta seguinte) e cala com a pausa do dono ou a sessão ocupada', () => {
    const c = doisCheckouts();
    const r = relogio(c);
    assert.equal(r.rc, 0, r.stderr);
    assert.equal(r.json.fala, true);
    assert.equal(r.json.abrir, true);
    assert.match(r.json.linhas.join('\n'), /está em 2 checkouts/);
    assert.ok(r.json.linhas.join('\n').includes(realpathSync(c.extras[0])));
    assert.doesNotMatch(r.json.linhas.join('\n'), /despachar|TB2/);
    assert.equal(r.json.linhas.filter((l) => /está em 2 checkouts/.test(l)).length, 1, 'o aviso sai 1 vez');
    assert.equal(relogio(c).json.abrir, false, 'a volta seguinte, com a mesma ficha, não abre de novo');
    const ocupada = doisCheckouts();
    const rOcupada = spawnSync(process.execPath, [RELOGIO, 'volta'], { cwd: ocupada.b, input: JSON.stringify({ agentes: [], propria: 'S1', ocupada: true }), encoding: 'utf8', env: ambienteDe(ocupada) });
    assert.equal(jsonDe(rOcupada.stdout).abrir, false, 'sessão ocupada: cala');
  });

  test('varios-sem-plano-na-raiz: oQueDizerDoPlano cala com a pausa do dono, com a sessão ocupada e sem aviso; fala com a pausa do orquestrador; a classe é do texto do aviso', () => {
    const f = { entrega: 'GM-10', eventos: [], aviso: 'a entrega GM-10 está em 2 checkouts (/x em a; /y em b): leio da raiz principal', ocupada: false, pausa: null };
    const diz = oQueDizerDoPlano(f);
    assert.match(diz.linhas[0], /^GM-10: a entrega GM-10 está em 2 checkouts .* Nenhum plano foi lido/);
    assert.match(diz.classe, /^parada-[0-9a-f]{12}$/);
    assert.equal(oQueDizerDoPlano({ ...f }).classe, diz.classe, 'o mesmo aviso, a mesma classe');
    assert.notEqual(oQueDizerDoPlano({ ...f, aviso: `${f.aviso}!` }).classe, diz.classe, 'outro aviso, outra classe');
    assert.notEqual(oQueDizerDoPlano({ ...f, pausa: 'orquestrador' }), null, 'a pausa do orquestrador não cala');
    assert.equal(oQueDizerDoPlano({ ...f, pausa: 'dono' }), null);
    assert.equal(oQueDizerDoPlano({ ...f, ocupada: true }), null);
    assert.equal(oQueDizerDoPlano({ ...f, aviso: '' }), null);
    assert.equal(oQueDizerDoPlano({ ...f, aviso: null }), null);
    assert.equal(oQueDizerDoPlano({ ...f, aviso: 'x\ny'.repeat(300) }).linhas[0].includes('\n'), false, 'o aviso vira 1 linha');
  });

  test('varios-sem-plano-na-raiz: com o plano só no outro checkout (C), o aviso é o mesmo: o plano de nenhum se lê', () => {
    const c = doisCheckouts();
    rmSync(c.pastaB, { recursive: true, force: true });
    mkdirSync(join(c.extras[0], '.harness', 'entregas', 'GM-10'), { recursive: true });
    writeFileSync(join(c.extras[0], '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify(PLANO_B));
    assert.match(stop(c).json.systemMessage, /está em 2 checkouts/);
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false);
  });

  test('varios-sem-plano-na-raiz: com o plano na raiz o aviso de sempre (lê a raiz, sem o "nenhum plano lido") e o Stop decide pela raiz', () => {
    const c = cena({ plano: 'raiz', outros: [{ branch: 'enabler/GM-10-c' }] });
    const r = stop(c);
    assert.match(r.json.reason, /despache TR2/);
    assert.match(r.json.systemMessage, /está em 2 checkouts/);
    assert.doesNotMatch(r.json.systemMessage, /nenhum plano lido/);
  });

  test('publicada-com-varios-checkouts: sem plano achado e 2 checkouts, a entrega com o PR da spec mesclado NÃO é publicada (nem pela raiz da sessão, nem pela principal)', () => {
    const c = doisCheckouts({ eventos: PR_DA_SPEC_R2 });
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false);
    assert.equal(entregaPublicada(c.principal, 'GM-10', 'S1'), false);
    assert.equal(entregaPublicada(c.extras[0], 'GM-10', 'S1'), false);
  });

  test('publicada-com-varios-checkouts: entrega.encerrada no diário decide sozinha, com 2 checkouts e sem plano', () => {
    const c = doisCheckouts({ eventos: ENCERRADA });
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), true);
    mudo(stop(c));
  });

  test('publicada-com-varios-checkouts: entrega sem checkout nenhum segue como hoje (os fatos publicam) e com 1 checkout também', () => {
    const sem = cena({ plano: 'nenhum', emVoo: false, eventos: PR_DA_SPEC_R2 });
    g(sem.b, 'checkout', '-q', '-b', 'trabalho-sem-id');
    assert.equal(entregaPublicada(sem.principal, 'GM-10', 'S1'), true, 'nenhum checkout carrega a entrega');
    const um = cena({ plano: 'nenhum', emVoo: false, eventos: PR_DA_SPEC_R2 });
    assert.equal(entregaPublicada(um.b, 'GM-10', 'S1'), true, 'um checkout só, sem plano: como hoje');
    const dois = doisCheckouts({ plano: 'nenhum', eventos: PR_DA_SPEC_R2 });
    assert.equal(entregaPublicada(dois.b, 'GM-10', 'S1'), false, 'dois, sem plano em lugar nenhum: a dúvida vale');
  });

  test('pergunta-com-varios-checkouts: a pergunta ao dono sem motivo passa avisando (a guarda não lê o plano de nenhum) e a marca do dono não se grava, avisando', () => {
    const c = doisCheckouts();
    const p = hookDaGuarda(c, FORMA_PERGUNTA);
    assert.notEqual(p.decisao, 'deny');
    assert.match(p.systemMessage, /não se sabe em qual checkout está o plano da entrega/);
    const m = hookDaGuarda(c, PROMPT_DO_DONO);
    assert.match(m.stderr, /não se sabe em qual checkout está o plano da entrega/);
    assert.equal(tiposEm(c.pastaPrincipal, 'dono.prompt').length, 0);
    assert.deepEqual(eventosEm(c.pastaB).filter((e) => e.tipo === 'dono.prompt'), []);
  });

  test('pergunta-com-varios-checkouts: com um checkout só e o plano nele a pergunta nega e a marca grava (o controle)', () => {
    const c = cena({ plano: 'sec', emVoo: false });
    assert.equal(hookDaGuarda(c, FORMA_PERGUNTA).decisao, 'deny');
    hookDaGuarda(c, PROMPT_DO_DONO);
    assert.equal(tiposEm(c.pastaPrincipal, 'dono.prompt').length, 1);
  });
});

describe('o checkout da sessão é o candidato: reftable e checkout movido', () => {
  /** git que não sabe reftable não entra na prova: a cena de reftable é pulada (a prova do produto é a de arquivo, também nas outras). */
  const reftableOk = reftableDisponivel();
  const comReftable = { skip: !reftableOk && 'o git desta máquina não faz repositório reftable' };

  /** Move a pasta de B à mão, sem `git worktree repair`: o `.git` de B segue apontando o registro, mas o registro aponta a pasta antiga. */
  function movida(c) {
    const novo = join(novoTmp('t13-mov-'), 'b-movida');
    renameSync(c.b, novo);
    return { ...c, b: novo, pastaB: join(novo, '.harness', 'entregas', 'GM-10') };
  }

  test('reftable-acha-o-plano-de-b: o repositório tem o HEAD de cada registro em refs/heads/.invalid e a worktree de uma task registrada (o arquivo não prova o único): o Stop e o relógio acham o plano de B pelo git', comReftable, () => {
    const c = cena({ plano: 'sec', reftable: true, outros: [{ branch: 'wt/GM-10-T1' }] });
    assert.match(readFileSync(join(c.principal, '.git', 'worktrees', 'b', 'HEAD'), 'utf8'), /\.invalid/, 'a cena é reftable de verdade');
    const r = stop(c);
    assert.equal(r.json?.decision, 'block', r.stdout);
    assert.match(r.json.reason, /despache TB2 \(implementador\)/);
    assert.match(relogio(c).json.linhas[0], /despachar TB2/);
    const so = cena({ plano: 'sec', reftable: true });
    const semGit = stop(so);
    assert.equal(semGit.json?.decision, 'block', 'sem a worktree da task o arquivo basta (a sessão prova o próprio registro)');
    assert.match(semGit.json.reason, /despache TB2/);
  });

  test('reftable-acha-o-plano-de-b: a guarda prova por arquivo que B é o único (a branch da sessão e nenhum outro secundário): publicada false, pergunta nega, marca grava', comReftable, () => {
    const c = cena({ plano: 'sec', emVoo: false, reftable: true, eventos: PR_DA_SPEC_R2 });
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false, 'o plano de B está aberto');
    assert.equal(hookDaGuarda(c, FORMA_PERGUNTA).decisao, 'deny');
    hookDaGuarda(c, PROMPT_DO_DONO);
    assert.equal(tiposEm(c.pastaPrincipal, 'dono.prompt').length, 1);
    const fechada = cena({ plano: 'sec', emVoo: false, reftable: true, eventos: [...PR_DA_SPEC_R2, ...INTEGRADA('T1'), ...INTEGRADA('TB2')] });
    assert.equal(entregaPublicada(fechada.b, 'GM-10', 'S1'), true, 'o plano de B lido vale nos dois sentidos');
  });

  test('reftable-nao-prova-o-unico: com outro secundário registrado (a worktree de uma task) a guarda não lê o plano de ninguém: publicada false, a pergunta passa avisando e a marca não grava (limite escrito no código, T12); o Stop e o relógio seguem achando o plano pelo git', comReftable, () => {
    const c = cena({ plano: 'sec', reftable: true, eventos: PR_DA_SPEC_R2, outros: [{ branch: 'wt/GM-10-T1' }] });
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false);
    const p = hookDaGuarda(c, FORMA_PERGUNTA);
    assert.notEqual(p.decisao, 'deny');
    assert.match(p.systemMessage, /não se sabe em qual checkout está o plano da entrega/);
    hookDaGuarda(c, PROMPT_DO_DONO);
    assert.equal(tiposEm(c.pastaPrincipal, 'dono.prompt').length, 0);
    const s = stop(c);
    assert.equal(s.json?.decision, 'block', s.stdout);
    assert.match(s.json.reason, /despache TB2/);
  });

  test('reftable-2-checkouts: 2 checkouts da entrega em reftable, a raiz sem plano ⇒ o git diz 2 e o Stop avisa a lista, sem ler o plano de B; a publicada diz false', comReftable, () => {
    const c = cena({ plano: 'sec', emVoo: false, reftable: true, eventos: PR_DA_SPEC_R2, outros: [{ branch: 'enabler/GM-10-c' }] });
    const r = stop(c);
    assert.equal(r.json?.decision, undefined, r.stdout);
    assert.match(r.json.systemMessage, /está em 2 checkouts/);
    assert.match(r.json.systemMessage, /nenhum plano lido/);
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false);
    assert.equal(relogio(c).json.abrir, true);
  });

  test('reftable-git-parado: o git que não responde ao worktree list em reftable não deixa o Stop mudo: ele diz a causa e não decide, dentro do prazo do hook', comReftable, () => {
    const c = cena({ plano: 'sec', emVoo: false, reftable: true, outros: [{ branch: 'wt/GM-10-T1' }] });
    const registro = novoRegistro();
    const bin = gitFalso({ registro, trava: ['worktree'] });
    const r = stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` }, timeout: 4800 });
    assert.equal(r.rc, 0, `o Stop não acabou no prazo: ${r.stderr}`);
    assert.equal(r.json?.decision, undefined);
    assert.match(r.json?.systemMessage ?? '', /git worktree list falhou/);
    assert.match(r.json.systemMessage, /nenhum plano lido, nada decidido/);
    assert.equal(chamadas(registro).filter((l) => /(^| )worktree( |$)/.test(l)).length, 1, 'a lista dos checkouts foi pedida 1 vez');
  });

  test('reftable-git-lento: sem prazo para o git (o gasto até o plano já esgotou o hook) o Stop não pergunta ao git, diz que ele está lento e não decide; nunca fica mudo', comReftable, () => {
    const c = cena({ plano: 'sec', emVoo: false, reftable: true, outros: [{ branch: 'wt/GM-10-T1' }] });
    const registro = novoRegistro();
    const bin = gitFalso({ registro, lento: 0.8 });
    const r = stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` }, timeout: 20_000 });
    assert.equal(r.json?.decision, undefined, r.stdout);
    assert.match(r.json?.systemMessage ?? '', /o git está lento: não consegui achar o plano da entrega/);
    assert.match(r.json.systemMessage, /nenhum plano lido, nada decidido/);
    assert.equal(chamadas(registro).filter((l) => /(^| )worktree( |$)/.test(l)).length, 0, 'sem prazo, o worktree list não se pergunta');
  });

  test('reftable-git-lento-plano-so-em-b: com o git a 0,15 e a 0,3 s por chamada e o plano só em B, o Stop pergunta o worktree list com o prazo que resta (só 1 pergunta, não 4) e decide pelo plano de B, como a 2.9.0', comReftable, () => {
    for (const lento of [0.15, 0.3]) {
      const c = cena({ plano: 'sec', emVoo: true, reftable: true, outros: [{ branch: 'wt/GM-10-T1' }] });
      const registro = novoRegistro();
      const bin = gitFalso({ registro, lento });
      const r = stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` }, timeout: 20_000 });
      assert.equal(r.json?.decision, 'block', `git a ${lento} s: ${r.stdout}`);
      assert.match(r.json.reason, /despache TB2 \(implementador\)/);
      assert.equal(chamadas(registro).filter((l) => /(^| )worktree( |$)/.test(l)).length, 1, `git a ${lento} s: a lista dos checkouts foi pedida 1 vez`);
    }
  });

  test('checkout-movido-a-mao: B movido sem `git worktree repair` (o registro aponta a pasta antiga): o Stop acha o plano de B, e a guarda também, porque o checkout da sessão é o candidato', () => {
    const c = movida(cena({ plano: 'sec', emVoo: false, eventos: PR_DA_SPEC_R2 }));
    assert.equal(existsSync(join(c.principal, '.git', 'worktrees', 'b', 'gitdir')), true);
    const s = stop(c);
    assert.equal(s.json?.decision, 'block', `${s.stdout} ${s.stderr}`);
    assert.match(s.json.reason, /despache (T1|TB2)/);
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false, 'o plano de B está aberto');
    assert.equal(hookDaGuarda(c, FORMA_PERGUNTA).decisao, 'deny');
    const fechada = movida(cena({ plano: 'sec', emVoo: false, eventos: [...PR_DA_SPEC_R2, ...INTEGRADA('T1'), ...INTEGRADA('TB2')] }));
    assert.equal(entregaPublicada(fechada.b, 'GM-10', 'S1'), true, 'o plano de B lido vale nos dois sentidos');
  });

  test('checkout-movido-a-mao: só a sessão de B tem o candidato: visto da raiz principal (outra sessão) o checkout movido não se acha e o plano de B não se lê', () => {
    const c = movida(cena({ plano: 'sec', emVoo: false, eventos: PR_DA_SPEC_R2 }));
    assert.equal(dirDoPlanoPorArquivo(c.principal, 'GM-10', true).secundarios, 0, 'o registro aponta a pasta antiga, que não existe mais');
    assert.equal(dirDoPlanoPorArquivo(c.principal, 'GM-10', true, c.b).secundarios, 1, 'com a sessão de B como candidata o checkout se acha');
  });

  test('checkout-movido-a-mao: movido e em reftable, o checkout da sessão ainda é o candidato (o git diz as branches e o arquivo, só a sessão)', comReftable, () => {
    const c = movida(cena({ plano: 'sec', emVoo: false, reftable: true, eventos: PR_DA_SPEC_R2 }));
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false);
    assert.equal(hookDaGuarda(c, FORMA_PERGUNTA).decisao, 'deny');
  });
});

describe('o git parado e o plano só na raiz', () => {
  test('git-parado-plano-so-na-raiz: com o git sem responder à branch e o plano só na raiz principal o Stop avisa a causa (a 2.9.0 também era muda, aqui avisa)', () => {
    const c = cena({ plano: 'raiz', emVoo: false });
    const registro = novoRegistro();
    const bin = gitFalso({ registro, quebra: ['symbolic-ref'] });
    const r = stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` } });
    assert.match(r.json?.systemMessage ?? '', /o git saiu com 128/);
    assert.equal(r.json?.decision, undefined);
  });

  test('git-parado-plano-so-na-raiz: o plano só no único checkout da entrega também conta, e 2 checkouts sem plano na raiz também (há loop)', () => {
    const quebrado = (c) => stop(c, { extra: { PATH: `${gitFalso({ registro: novoRegistro(), quebra: ['symbolic-ref'] })}:${FERR}:${c.amb.env.PATH}` } });
    assert.match(quebrado(cena({ plano: 'sec', emVoo: false })).json?.systemMessage ?? '', /o git saiu com 128/);
    const emC = doisCheckouts();
    rmSync(emC.pastaB, { recursive: true, force: true });
    mkdirSync(join(emC.extras[0], '.harness', 'entregas', 'GM-10'), { recursive: true });
    writeFileSync(join(emC.extras[0], '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify(PLANO_B));
    assert.match(quebrado(emC).json?.systemMessage ?? '', /o git saiu com 128/, 'a sessão sem plano e 2 checkouts: há loop');
  });

  test('git-parado-plano-so-na-raiz: sem plano em lugar nenhum o Stop segue mudo (a regra de sempre) e a pausa o cala', () => {
    const quebrado = (c) => stop(c, { extra: { PATH: `${gitFalso({ registro: novoRegistro(), quebra: ['symbolic-ref'] })}:${FERR}:${c.amb.env.PATH}` } });
    mudo(quebrado(cena({ plano: 'nenhum', emVoo: false })));
    const c = cena({ plano: 'raiz', emVoo: false });
    mkdirSync(join(c.b, '.harness'), { recursive: true });
    writeFileSync(join(c.b, '.harness', 'PAUSAR'), '');
    mudo(quebrado(c));
  });
});

// ───────────────────────────────────────────────────────────────────────────── r2: um sítio, uma cena (R1 a R5 do review r1)

describe('cada leitura mudada tem a sua cena', () => {
  const sobRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  /** O diário da GM-20 na raiz principal (só lá, nunca em B) e o plano de B com a TB2 segurada por ela (`serial_com`). */
  function comContenda(c, eventosDaOutra) {
    writeFileSync(join(c.pastaB, 'plano.json'), JSON.stringify({ entrega: 'GM-10', tasks: [T('T1'), { ...T('TB2'), serial_com: ['GM-20:T5'] }] }));
    const outra = join(c.principal, '.harness', 'entregas', 'GM-20');
    mkdirSync(outra, { recursive: true });
    eventosDaOutra.forEach(([tipo, dados], i) => {
      assert.equal(diario.append(outra, 'loop', { ts: new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados }).ok, true);
    });
  }
  const T5_EM_VOO = [['task.iniciada', { task: 'T5', papel: 'implementador', dono: DONA_S9 }]];
  /** Uma dona viva de outra sessão (pid nulo: "viva", sem processo que se leia). */
  const DONA_VIVA = { sessao: 'SX', pid: null, inicio: null, config: 'a'.repeat(12) };

  test('versao-alvo-do-plano-de-b: a spec que o plano só de B aponta, e que só existe em B, dá a versão-alvo: o PR da virada para essa pré-versão publica a entrega (R1)', () => {
    const publicada = (versao, movido = false) => {
      const c = cena({ plano: 'sec', emVoo: false, eventos: [
        ['fato.medido', { chave: 'spec', fonte: 'arquivo', valor: { caminho: 'docs/spec-b.md', sha256: H, secoes: 1 } }],
        ['fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', via: 'head', base: 'main', branch: 'enabler/GM-10-b', pre_versao: '1.0.0-rc', mergeado_em: '2026-01-01T00:00:00.000Z' } }],
        ...INTEGRADA('T1'), ...INTEGRADA('TB2'),
      ] });
      writeFileSync(join(c.pastaB, 'plano.json'), JSON.stringify({ ...PLANO_B, spec: 'docs/spec-b.md' }));
      mkdirSync(join(c.b, 'docs'), { recursive: true });
      writeFileSync(join(c.b, 'docs', 'spec-b.md'), `# Spec\nVersão: ${versao}\n`);
      const novo = movido ? join(novoTmp('t13-mov-'), 'b-movida') : c.b;
      if (movido) renameSync(c.b, novo);
      return entregaPublicada(novo, 'GM-10', 'S1');
    };
    assert.equal(publicada('1.0.0-rc', true), true, 'e com B movido à mão, que só a própria sessão acha');
    assert.equal(publicada('1.0.0-rc'), true, 'a versão-alvo é a pré-versão do PR: ele não é virada e publica');
    assert.equal(publicada('2.0.0'), false, 'com outra versão-alvo o PR é virada de pré-versão e não publica (o controle)');
  });

  test('contenda-so-alheia-lida-na-raiz-principal: o aviso de quem só tem task alheia em voo diz a ação livre pela contenda lida no diário da GM-20 da raiz principal (R2)', () => {
    const rodar = (eventosDaOutra) => {
      const c = cena({ plano: 'sec', emVoo: false });
      assert.equal(diario.append(join(c.principal, '.harness', 'entregas', 'GM-10'), 'loop', { ...EV_T1_EM_VOO, dados: { ...EV_T1_EM_VOO.dados, dono: DONA_VIVA } }).ok, true);
      comContenda(c, eventosDaOutra);
      return stop(c).json;
    };
    const livre = rodar(INTEGRADA('T5'));
    assert.equal(livre?.decision, undefined, 'só avisa');
    assert.match(livre.systemMessage, /a dona dela é outra sessão viva/);
    assert.match(livre.systemMessage, /Há ação livre, de quem tem a task em voo: despache TB2/, 'a T5 integrada na raiz principal solta a TB2');
    const segurada = rodar(T5_EM_VOO);
    assert.match(segurada.systemMessage, /a dona dela é outra sessão viva/);
    assert.doesNotMatch(segurada.systemMessage, /Há ação livre/, 'com a T5 em voo a TB2 segue segurada');
  });

  test('aprendizados-do-cartao-na-raiz-principal: o cartão no secundário traz o aprendizado D que só a árvore da raiz principal tem (R4)', () => {
    const c = cena({ plano: 'raiz', emVoo: false });
    const outra = join(c.principal, '.harness', 'entregas', 'GM-77');
    mkdirSync(outra, { recursive: true });
    const r0 = diario.append(outra, 'loop', { ts: '2026-01-02T00:00:00.000Z', autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: 'aprendizado', dados: { tipo: 'E', status: 'D', gatilho: null, evidencia: { eventos: [{ sessao: 'loop', seq: 1 }] }, regra: 'a regra que so a raiz principal tem', entra_em: ['instantaneo'] } });
    assert.equal(r0.ok, true, JSON.stringify(r0));
    const r = cartao(c, { origem: 'startup' });
    assert.equal(r.rc, 0, r.stderr);
    assert.match(r.json.hookSpecificOutput.additionalContext, /^Aprendizados \(1\):$/m);
    assert.match(r.json.hookSpecificOutput.additionalContext, /a regra que so a raiz principal tem/);
  });

  test('plano-ilegivel-nunca-publica: o plano só de B que não se lê (a pasta dele sem permissão) ⇒ a entrega não é dada por publicada, mesmo com o PR da spec mesclado (R5)', { skip: sobRoot }, () => {
    const c = cena({ plano: 'sec', emVoo: false, eventos: PR_DA_SPEC_R2 });
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false, 'o controle: com o plano de B aberto a entrega não é publicada');
    const mudo0 = cena({ plano: 'nenhum', emVoo: false, eventos: PR_DA_SPEC_R2 });
    assert.equal(entregaPublicada(mudo0.b, 'GM-10', 'S1'), true, 'e sem plano em lugar nenhum os fatos publicam');
    chmodSync(c.pastaB, 0o000);
    try {
      assert.equal(dirDoPlanoPorArquivo(c.principal, 'GM-10').planoIlegivel, true);
      assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false, 'o plano de B existe e não se lê: nunca publicada');
    } finally { chmodSync(c.pastaB, 0o755); }
  });
});

describe('entrega-no-principal-igual', () => {
  test('entrega-no-principal-igual: o plano da raiz que não abre segue "ilegível (EACCES)", sem o texto novo do checkout', { skip: typeof process.getuid === 'function' && process.getuid() === 0 }, () => {
    const amb = ambiente({ branch: 'enabler/GM-10-p', plano: PLANO_R, config: ONBOARDING });
    const c = { amb, b: amb.dir, principal: amb.dir };
    const entregas = join(amb.dir, '.harness', 'entregas');
    chmodSync(entregas, 0o000);
    try {
      const r = stop(c, { cwd: c.b, projeto: c.b });
      assert.match(r.json?.systemMessage ?? '', /plano\.json da entrega GM-10 ilegível \(EACCES\)/);
      assert.doesNotMatch(r.json.systemMessage, /não se leu/);
    } finally { chmodSync(entregas, 0o755); }
  });

  test('entrega-no-principal-igual: Stop, relógio, cartão, custo e guarda numa sessão da raiz principal (sem checkout secundário) dão o que davam', () => {
    const amb = ambiente({ branch: 'enabler/GM-10-p', plano: PLANO_R, config: ONBOARDING });
    amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA_S9 }]]);
    const c = { amb, b: amb.dir, principal: amb.dir, pastaPrincipal: amb.entregas, pastaB: amb.entregas };
    const s = stop(c, { cwd: c.b, projeto: c.b });
    assert.match(s.json.reason, /despache TR2 \(implementador\)/);
    const rl = relogio(c, { cwd: c.b, projeto: c.b });
    assert.equal(rl.json.fala, true);
    assert.match(rl.json.linhas[0], /despachar TR2/);
    assert.equal(rl.json.linhas.length, 2, 'sem aviso de plano: só as 2 linhas de sempre');
    assert.equal(s.json.systemMessage?.includes('plano lido'), false);
    const ct = cartao(c, { origem: 'startup', cwd: c.b, projeto: c.b });
    assert.equal(ct.rc, 0, ct.stderr);
    assert.equal(tiposEm(c.pastaPrincipal, 'sessao.inicio').length, 1);
    assert.equal(tiposEm(c.pastaPrincipal, 'guarda.heartbeat').length, 1);
    const h = rodarBruto(JSON.stringify({ tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'x?', header: 'sem motivo', options: [{ label: 'a', description: 'a' }, { label: 'b', description: 'b' }], multiSelect: false }] }, session_id: 'S1', cwd: c.b }), { cwd: c.b, repo: c.b });
    assert.equal(h.decisao, 'deny');
  });
});

// ───────────────────────────────────────────────────────────────────────────── r3: a tabela do contrato na ordem, igual ao dirDoPlano

describe('o Stop e o relógio escolhem o plano como o dirDoPlano: cada linha da tabela do contrato', () => {
  const sobRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const reftableOk = reftableDisponivel();
  const EM_B = { raiz: 1_700_000_000, sec: 1_700_100_000 };
  const NA_RAIZ = { raiz: 1_700_100_000, sec: 1_700_000_000 };
  const MESMA = { raiz: 1_700_000_000, sec: 1_700_000_000 };
  /** Cada estado do plano: como a cena nasce, o que se faz com ela depois e o que desfaz. */
  const PLANOS = {
    'so-na-raiz': { cena: { plano: 'raiz' } },
    'so-no-secundario': { cena: { plano: 'sec' } },
    'nos-dois-iguais': { cena: { plano: 'ambos', datas: EM_B }, antes: (c) => writeFileSync(join(c.pastaB, 'plano.json'), JSON.stringify(PLANO_R)) },
    'nos-dois-raiz-mais-nova': { cena: { plano: 'ambos', datas: NA_RAIZ } },
    'nos-dois-secundario-mais-novo': { cena: { plano: 'ambos', datas: EM_B } },
    'nos-dois-empate': { cena: { plano: 'ambos', datas: MESMA } },
    'nos-dois-raiz-ilegivel': { cena: { plano: 'ambos', datas: EM_B }, ilegivel: 'raiz', skip: sobRoot },
    'nos-dois-secundario-ilegivel': { cena: { plano: 'ambos', datas: EM_B }, ilegivel: 'sec', skip: sobRoot },
  };
  const LINHAS = {
    'principal-fora-sem-outro': { cena: {} },
    'principal-fora-com-2-secundarios': { cena: { outros: [{ branch: 'enabler/GM-10-c' }] } },
    'principal-carrega-sem-outro': { cena: { principalNaEntrega: true } },
    'principal-carrega-com-2-secundarios': { cena: { principalNaEntrega: true, outros: [{ branch: 'enabler/GM-10-c' }] } },
  };
  const norm = (s) => String(s).replace(/\(([^)]*)\)/, (m, lista) => `(${lista.split('; ').sort().join('; ')})`);
  const legivel = (arq) => { try { readFileSync(arq, 'utf8'); return true; } catch { return false; } };

  /** Roda a cena e devolve o que o dirDoPlano (git rápido) diz e o que o Stop e o relógio fazem. */
  function medir(nomePlano, nomeLinha, reftable) {
    const p = PLANOS[nomePlano];
    const c = cena({ ...p.cena, ...LINHAS[nomeLinha].cena, reftable });
    p.antes?.(c);
    const arquivo = p.ilegivel === 'raiz' ? join(c.pastaPrincipal, 'plano.json') : p.ilegivel === 'sec' ? join(c.pastaB, 'plano.json') : null;
    if (arquivo !== null) chmodSync(arquivo, 0o000);
    try {
      esquecerWorktrees();
      const ref = dirDoPlano(c.b, 'GM-10');
      return { c, ref, s: stop(c), rl: relogio(c) };
    } finally { if (arquivo !== null) chmodSync(arquivo, 0o644); }
  }

  /** A task que o plano da pasta que o dirDoPlano escolheu oferece (o plano de B traz a TB2, o da raiz a TR2; com bytes iguais, o mesmo). */
  const tarefaDe = (ref) => JSON.parse(readFileSync(join(ref.dir, 'plano.json'), 'utf8')).tasks[1].id;
  const avisosDeDados = /plano lido: |está em \d+ checkouts|ilegível em /;

  function confere(nomePlano, nomeLinha, reftable) {
    const { c, ref, s, rl } = medir(nomePlano, nomeLinha, reftable);
    const rotulo = `${reftable ? 'reftable' : 'files'} · ${nomeLinha} · ${nomePlano} · dirDoPlano ${ref.motivo} ${ref.dir}`;
    const msg = norm(s.json?.systemMessage ?? '');
    const linhasRel = (rl.json?.linhas ?? []).map(norm);
    if (ref.aviso === null) {
      assert.doesNotMatch(msg, avisosDeDados, `${rotulo}: o Stop não dá o aviso que o dirDoPlano não dá`);
      assert.doesNotMatch(linhasRel.join('\n'), avisosDeDados, `${rotulo}: nem o relógio`);
    } else if (nomePlano === 'nos-dois-raiz-ilegivel') {
      // o plano da raiz que não abre: o Stop diz a causa do plano (a mesma da 2.9.0) em vez de decidir, e não segue para o resto
      assert.match(msg, /plano\.json da entrega GM-10 ilegível \(EACCES\); nada decidido/, `${rotulo}: ${msg}`);
    } else {
      assert.ok(msg.includes(norm(ref.aviso)), `${rotulo}: o aviso do Stop é o do dirDoPlano\n  ref: ${ref.aviso}\n  stop: ${msg}`);
      assert.ok(linhasRel.some((l) => l.includes(norm(ref.aviso))), `${rotulo}: o aviso do relógio é o do dirDoPlano\n  ${linhasRel.join('\n  ')}`);
    }
    const arquivo = join(ref.dir, 'plano.json');
    if (!existsSync(arquivo)) {
      assert.notEqual(s.json?.decision, 'block', `${rotulo}: sem plano na pasta escolhida o Stop não decide por outro`);
      assert.doesNotMatch(s.stdout, /despache T(R|B)2/, rotulo);
      assert.doesNotMatch(linhasRel.join('\n'), /despachar T(R|B)2/, rotulo);
    } else if (legivel(arquivo) && !nomePlano.endsWith('ilegivel')) {
      const t = tarefaDe(ref);
      assert.equal(s.json?.decision, 'block', `${rotulo}: ${s.stdout}`);
      assert.match(s.json.reason, new RegExp(`despache ${t} \\(implementador\\)`), `${rotulo}: o Stop lê a pasta do dirDoPlano`);
      assert.match(linhasRel[0] ?? '', new RegExp(`despachar ${t}`), `${rotulo}: o relógio também`);
    }
  }

  for (const reftable of [false, true]) {
    for (const nomeLinha of Object.keys(LINHAS)) {
      for (const nomePlano of Object.keys(PLANOS)) {
        const pulo = PLANOS[nomePlano].skip || (reftable && !reftableOk && 'o git desta máquina não faz repositório reftable')
          || (PLANOS[nomePlano].ilegivel !== undefined && (reftable || nomeLinha !== 'principal-fora-sem-outro') && 'a cena de plano ilegível vale no formato files, sem outro checkout');
        test(`equivalencia-com-dirDoPlano: ${reftable ? 'reftable' : 'files'}, ${nomeLinha}, plano ${nomePlano}`, { skip: pulo || false }, () => confere(nomePlano, nomeLinha, reftable));
      }
    }
  }
});

describe('linha 1 da tabela: o principal carrega a entrega, o plano é o da raiz', () => {
  const comReftable = { skip: !reftableDisponivel() && 'o git desta máquina não faz repositório reftable' };
  const NA_B = { raiz: 1_700_000_000, sec: 1_700_100_000 };
  const comGitFalso = (c, opcoes = {}) => {
    const registro = novoRegistro();
    const bin = gitFalso({ registro, ...opcoes });
    const r = stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` }, timeout: 4800 });
    return { r, lista: chamadas(registro).map((l) => l.replace(/\/[^ ]*/g, '<caminho>')) };
  };

  test('principal-ganha-o-plano: o principal na branch da entrega e o plano de B mais novo ⇒ o Stop e o relógio leem a raiz, sem pergunta de data, sem worktree list e sem aviso', () => {
    const c = cena({ plano: 'ambos', datas: NA_B, principalNaEntrega: true });
    const { r, lista } = comGitFalso(c);
    assert.match(r.json?.reason ?? '', /despache TR2 \(implementador\)/, r.stdout);
    assert.doesNotMatch(r.json.systemMessage ?? '', /plano lido|checkouts/);
    assert.equal(lista.filter((l) => /^(log|worktree|status)/.test(l)).length, 0, 'a branch do principal se lê do HEAD: nenhum git novo');
    const rl = relogio(c);
    assert.match(rl.json.linhas[0], /despachar TR2/);
    assert.equal(rl.json.linhas.length, 2, 'sem aviso de plano');
    // o controle: com o principal fora da entrega a data de B decide
    const fora = cena({ plano: 'ambos', datas: NA_B });
    assert.match(comGitFalso(fora).r.json.reason, /despache TB2/);
  });

  test('principal-ganha-o-plano: o principal carrega, a raiz sem plano e o plano só em B ⇒ nenhum plano se lê, e o Stop e o relógio AVISAM (nunca mudos): onde está o plano e o que fazer (a 2.9.0 só decidia na sessão de B, que lia o próprio checkout)', () => {
    const c = cena({ plano: 'sec', principalNaEntrega: true });
    const r = stop(c);
    assert.equal(r.rc, 0, r.stderr);
    assert.equal(r.json?.decision, undefined, 'não decide pelo plano de B');
    assert.match(r.json?.systemMessage ?? '', /o plano da entrega GM-10 não está na raiz principal: nenhum plano lido; abra a sessão nesse checkout ou leve o plano à raiz principal \(está em .*b em enabler\/GM-10-b/);
    const rl = relogio(c).json;
    assert.match(rl?.linhas?.join('\n') ?? '', /não está na raiz principal: nenhum plano lido/, 'o relógio avisa também');
    assert.doesNotMatch(rl.linhas.join('\n'), /despachar TB2/);
  });

  test('principal-ganha-o-plano: com o HEAD do principal provado (files, na main) mas um registro que o arquivo não confere (.invalid) e a raiz sem plano, o git diz onde está o plano: o de B, 1 worktree list', () => {
    const c = cena({ plano: 'sec', outros: [{ branch: 'wt/GM-10-T1' }] });
    writeFileSync(join(c.principal, '.git', 'worktrees', 'x', 'HEAD'), 'ref: refs/heads/.invalid\n');
    assert.equal(principalCarregaEntrega(c.principal, 'GM-10', c.b), 'nao', 'o principal está na main: provado por arquivo');
    assert.equal(dirDoPlanoPorArquivo(c.principal, 'GM-10', true, c.b).duvida, true, 'e o registro sem branch é dúvida');
    const { r, lista } = comGitFalso(c);
    assert.match(r.json?.reason ?? '', /despache TB2 \(implementador\)/, r.stdout);
    assert.equal(lista.filter((l) => /^worktree/.test(l)).length, 1, 'o git foi perguntado 1 vez');
  });

  test('principal-ganha-o-plano: a contenda serial se lê no diário da raiz principal também quando o principal carrega a entrega (T5 da GM-20 integrada libera a TR2, em voo a segura)', () => {
    const rodar = (eventosDaOutra) => {
      const c = cena({ plano: 'raiz', principalNaEntrega: true });
      writeFileSync(join(c.pastaPrincipal, 'plano.json'), JSON.stringify({ entrega: 'GM-10', tasks: [T('T1'), { ...T('TR2'), serial_com: ['GM-20:T5'] }] }));
      const outra = join(c.principal, '.harness', 'entregas', 'GM-20');
      mkdirSync(outra, { recursive: true });
      eventosDaOutra.forEach(([tipo, dados], i) => {
        const r = diario.append(outra, 'loop', { ts: new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados });
        assert.equal(r.ok, true, JSON.stringify(r));
      });
      return stop(c).json?.reason ?? '';
    };
    assert.match(rodar(INTEGRADA('T5')), /despache .*TR2/, 'a T5 está integrada no diário da GM-20 da raiz principal');
    assert.doesNotMatch(rodar([['task.iniciada', { task: 'T5', papel: 'implementador', dono: DONA_S9 }]]), /despache/, 'em voo a TR2 espera');
  });

  test('principal-ganha-o-plano: em reftable uma pergunta ao git que passa de 1/4 do que resta do hook é cortada (o worktree list de 1,3 s com o plano nos dois): a raiz vale com o aviso, dentro do prazo', comReftable, () => {
    const c = cena({ plano: 'ambos', datas: NA_B, reftable: true });
    const registro = novoRegistro();
    const bin = gitFalso({ registro, lentoEm: [['worktree', 1.3]] });
    const r = stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` }, timeout: 4800 });
    assert.equal(r.rc, 0, `o Stop não acabou no prazo: ${r.stderr}`);
    assert.match(r.json?.reason ?? '', /despache TR2/, r.stdout);
    assert.match(r.json.systemMessage ?? '', /git worktree list falhou/);
    assert.equal(chamadas(registro).filter((l) => /^worktree/.test(l)).length, 1, 'a pergunta se fez 1 vez e não se repete');
  });

  test('principal-ganha-o-plano: o principal carrega e há 2 secundários da entrega ⇒ a raiz sem o aviso de checkouts (a linha 1 não tem aviso)', () => {
    const c = cena({ plano: 'raiz', principalNaEntrega: true, outros: [{ branch: 'enabler/GM-10-c' }] });
    const r = stop(c);
    assert.match(r.json?.reason ?? '', /despache TR2/);
    assert.doesNotMatch(r.json.systemMessage ?? '', /checkouts/);
  });

  test('principal-ganha-o-plano: em reftable (o HEAD do principal não diz a branch) o git diz que o principal carrega: a raiz, 1 worktree list, sem aviso', comReftable, () => {
    const c = cena({ plano: 'ambos', datas: NA_B, principalNaEntrega: true, reftable: true });
    assert.match(readFileSync(join(c.principal, '.git', 'HEAD'), 'utf8'), /\.invalid/, 'a cena é reftable de verdade');
    const { r, lista } = comGitFalso(c);
    assert.match(r.json?.reason ?? '', /despache TR2 \(implementador\)/, r.stdout);
    assert.doesNotMatch(r.json.systemMessage ?? '', /plano lido|checkouts/);
    assert.equal(lista.filter((l) => /^worktree/.test(l)).length, 1, 'o git foi perguntado 1 vez');
  });

  test('principal-ganha-o-plano: em reftable com o plano só na raiz e nenhum registro sem branch, o git não se pergunta (como a 2.9.0)', comReftable, () => {
    const c = cena({ plano: 'raiz', reftable: true });
    const { r, lista } = comGitFalso(c);
    assert.match(r.json?.reason ?? '', /despache TR2/, r.stdout);
    assert.equal(lista.filter((l) => /^(log|worktree|status)/.test(l)).length, 0);
  });

  test('principal-ganha-o-plano: em reftable com o git parado e o plano nos dois, o Stop lê a raiz com o aviso dentro do prazo (nunca troca por B)', comReftable, () => {
    const c = cena({ plano: 'ambos', datas: NA_B, reftable: true });
    const { r } = comGitFalso(c, { trava: ['worktree'] });
    assert.equal(r.rc, 0, `o Stop não acabou no prazo: ${r.stderr}`);
    assert.match(r.json?.reason ?? '', /despache TR2/, r.stdout);
    assert.match(r.json.systemMessage ?? '', /git worktree list falhou/);
  });

  test('principal-ganha-o-plano: a sessão no próprio principal, em reftable, não pergunta nada ao git: a raiz vale mesmo com o plano de B mais novo', comReftable, () => {
    const c = cena({ plano: 'ambos', datas: NA_B, principalNaEntrega: true, reftable: true });
    const registro = novoRegistro();
    const bin = gitFalso({ registro });
    const r = stop(c, { cwd: c.principal, projeto: c.principal, extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` }, timeout: 4800 });
    assert.match(r.json?.reason ?? '', /despache TR2 \(implementador\)/, r.stdout);
    assert.doesNotMatch(r.json.systemMessage ?? '', /plano lido|checkouts/);
    assert.equal(chamadas(registro).filter((l) => /^(log|worktree|status)/.test(l)).length, 0, 'a sessão é o principal: ele carrega por construção');
  });

  test('principal-ganha-o-plano: em reftable com o git lento (sem prazo para perguntar) e o plano nos dois, a raiz vale com o aviso de que não se conferiu, sem worktree list', comReftable, () => {
    const c = cena({ plano: 'ambos', datas: NA_B, reftable: true });
    const registro = novoRegistro();
    const bin = gitFalso({ registro, lento: 0.8 });
    const r = stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` }, timeout: 20_000 });
    assert.match(r.json?.reason ?? '', /despache TR2/, r.stdout);
    assert.match(r.json.systemMessage ?? '', /o git está lento: não consegui conferir em que checkout está o plano da entrega, leio o da raiz/);
    assert.doesNotMatch(r.json.systemMessage, /nenhum plano lido/);
    assert.equal(chamadas(registro).filter((l) => /^worktree/.test(l)).length, 0);
  });
});

describe('principalCarregaEntrega: o que o HEAD do principal prova', () => {
  /** Uma raiz com `.git/HEAD` do conteúdo dado (nada além). */
  function raizComHead(conteudo) {
    const d = novoTmp('t13-head-');
    mkdirSync(join(d, '.git'), { recursive: true });
    if (conteudo !== null) writeFileSync(join(d, '.git', 'HEAD'), conteudo);
    return d;
  }
  const prova = (conteudo, entrega = 'GM-10', sessao = null) => principalCarregaEntrega(raizComHead(conteudo), entrega, sessao);

  test('principal-carrega-o-que-o-head-diz: a branch da entrega carrega; outra entrega, main, branch de task e HEAD solto não', () => {
    assert.equal(prova('ref: refs/heads/enabler/GM-10-a\n'), 'sim');
    assert.equal(prova('ref: refs/heads/enabler/GM-10-a  \n'), 'sim', 'o espaço depois do nome não entra nele');
    assert.equal(prova('ref: refs/heads/main\n'), 'nao');
    assert.equal(prova('ref: refs/heads/enabler/GM-11-a\n'), 'nao', 'outra entrega');
    assert.equal(prova('ref: refs/heads/enabler/GM-100-a\n'), 'nao', 'GM-100 não é GM-10');
    assert.equal(prova('ref: refs/heads/wt/GM-10-T1\n'), 'nao', 'a branch de task não conta como a da entrega');
    assert.equal(prova(`${'a'.repeat(40)}\n`), 'nao', 'HEAD solto (sha)');
    assert.equal(prova(`${'b'.repeat(64)}\n`), 'nao', 'HEAD solto (sha 256)');
  });

  test('principal-carrega-o-que-o-head-diz: o que o arquivo não prova é nao_provado, nunca nao: reftable, texto fora da forma, HEAD ausente, grande demais', () => {
    assert.equal(prova('ref: refs/heads/.invalid\n'), 'nao_provado');
    assert.equal(prova('ref: refs/heads/.invalid  \n'), 'nao_provado', 'o espaço depois do nome não o disfarça');
    assert.equal(prova('qualquer coisa\n'), 'nao_provado');
    assert.equal(prova(''), 'nao_provado');
    assert.equal(prova(null), 'nao_provado');
    const linha = 'ref: refs/heads/enabler/GM-10-a\n';
    assert.equal(prova(linha + ' '.repeat(4096 - linha.length)), 'sim', 'no teto de leitura (4096 bytes) ainda se lê');
    assert.equal(prova(linha + ' '.repeat(4097 - linha.length)), 'nao_provado', 'acima do teto de leitura (4097 bytes)');
    assert.equal(prova(`${'a'.repeat(40)} lixo\n`), 'nao_provado', 'sha seguido de texto');
    assert.equal(prova('abc123\n'), 'nao_provado', 'hexadecimal curto demais para ser um sha');
    const semGit = novoTmp('t13-semgit-');
    assert.equal(principalCarregaEntrega(semGit, 'GM-10', null), 'nao_provado', 'sem .git');
  });

  test('principal-carrega-o-que-o-head-diz: a sessão que é o principal carrega por construção (a entrega vem da branch dela), sem ler o HEAD', () => {
    const d = raizComHead('ref: refs/heads/main\n');
    assert.equal(principalCarregaEntrega(d, 'GM-10', d), 'sim');
    assert.equal(principalCarregaEntrega(d, 'GM-10', join(d, 'outra')), 'nao', 'a sessão de outra raiz não prova o principal');
  });
});

describe('o checkout da própria sessão em HEAD solto é não conferido', () => {
  test('b-em-head-solto: o rebase parado em B, o plano só em B e o PR da spec mesclado ⇒ a publicada diz false (o plano de B não se prova), a dúvida é dita', () => {
    const c = cena({ plano: 'sec', emVoo: false, eventos: PR_DA_SPEC_R2 });
    g(c.b, 'checkout', '-q', '--detach');
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), false);
    const pa = dirDoPlanoPorArquivo(c.principal, 'GM-10', true, c.b);
    assert.equal(pa.inconferidos, 1, 'o checkout da sessão sem branch conta como não conferido');
    assert.equal(pa.duvida, true);
    assert.equal(pa.secundarios, 0, 'e não como o que carrega a entrega');
  });

  test('b-em-head-solto: o controle: sem plano em lugar nenhum os fatos publicam a mesma entrega, e B em HEAD solto visto de outra sessão (a raiz principal) não conta', () => {
    const c = cena({ plano: 'nenhum', emVoo: false, eventos: PR_DA_SPEC_R2 });
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), true, 'sem plano achado os fatos decidem, como hoje');
    const d = cena({ plano: 'sec', emVoo: false });
    g(d.b, 'checkout', '-q', '--detach');
    const vista = dirDoPlanoPorArquivo(d.principal, 'GM-10', true, null);
    assert.equal(vista.inconferidos, 0, 'o HEAD solto de outra sessão não carrega nada e não é dúvida');
    assert.equal(vista.duvida, false);
  });
});

// ───────────────────────────────────────────────────────────────────────────── c2 r1: as duas invariantes (A: publicada só com prova; B: Stop e relógio nunca mudos com o plano noutro checkout)

const gravaPlano = (raiz, p = PLANO_B) => {
  mkdirSync(join(raiz, '.harness', 'entregas', 'GM-10'), { recursive: true });
  writeFileSync(join(raiz, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify(p));
};
/** Um rebase de verdade parado por conflito em `b`: o HEAD dele fica solto (sem branch). */
function rebaseParado(b) {
  writeFileSync(join(b, 'conflito.txt'), '1\n');
  g(b, 'add', 'conflito.txt');
  g(b, 'commit', '-q', '-m', 'b1');
  g(b, 'checkout', '-q', '-b', 'rival', 'HEAD~1');
  writeFileSync(join(b, 'conflito.txt'), '2\n');
  g(b, 'add', 'conflito.txt');
  g(b, 'commit', '-q', '-m', 'r1');
  g(b, 'checkout', '-q', 'enabler/GM-10-b');
  spawnSync('git', ['-C', b, 'rebase', '-q', 'rival'], { encoding: 'utf8' });
  assert.equal(spawnSync('git', ['-C', b, 'symbolic-ref', '-q', 'HEAD'], { encoding: 'utf8' }).status !== 0, true, 'o rebase parou: o HEAD de B está solto');
}
const registroDe = (c, nome = 'b') => join(c.principal, '.git', 'worktrees', nome);
const PUB = (c, de = c.principal) => entregaPublicada(de, 'GM-10', 'S1');

describe('invariante A: a entrega só é publicada com prova de que não há outro lugar com o plano', () => {
  const sobRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const SEM_PLANO = { plano: 'nenhum', emVoo: false, eventos: PR_DA_SPEC_R2 };

  test('publicada-so-com-prova: o controle: sem plano em lugar nenhum e todo registro conferido (B normal, uma worktree de task sem a pasta) os fatos publicam, vista da principal e de B e da worktree', () => {
    const c = cena({ ...SEM_PLANO, outros: [{ branch: 'wt/GM-10-T1' }] });
    assert.equal(PUB(c), true);
    assert.equal(PUB(c, c.b), true);
    assert.equal(PUB(c, c.extras[0]), true);
  });

  test('publicada-so-com-prova: o rebase parado de verdade em B (HEAD solto), sem plano nem pasta em lugar nenhum ⇒ false: o que o rebase deixou na pasta não diz o que a branch tem', () => {
    const c = cena(SEM_PLANO);
    rebaseParado(c.b);
    assert.equal(PUB(c), false);
    assert.equal(PUB(c, c.b), false, 'nem pela sessão do próprio B');
  });

  test('publicada-so-com-prova: B com o HEAD do registro em refs/heads/.invalid (reftable), sem plano em lugar nenhum ⇒ false', () => {
    const c = cena(SEM_PLANO);
    writeFileSync(join(registroDe(c), 'HEAD'), 'ref: refs/heads/.invalid\n');
    assert.equal(PUB(c), false);
  });

  test('publicada-so-com-prova: registro sem o `gitdir` e registro sem o `HEAD` ⇒ false cada um (não conferido, nunca ausente)', () => {
    const a = cena(SEM_PLANO);
    rmSync(join(registroDe(a), 'gitdir'));
    assert.equal(PUB(a), false, 'sem gitdir');
    const b = cena(SEM_PLANO);
    rmSync(join(registroDe(b), 'HEAD'));
    assert.equal(PUB(b), false, 'sem HEAD');
  });

  test('publicada-so-com-prova: registro com o HEAD maior que o limite ⇒ false (ilegível, nunca ausente)', () => {
    const c = cena(SEM_PLANO);
    assert.equal(lugaresDaEntrega(c.principal, 'GM-10', null).naoConferido, false, 'o controle: B normal é conferido');
    writeFileSync(join(registroDe(c), 'HEAD'), `ref: refs/heads/enabler/GM-10-b\n${'x'.repeat(5000)}`);
    assert.equal(PUB(c), false);
    assert.equal(lugaresDaEntrega(c.principal, 'GM-10', null).naoConferido, true);
  });

  test('publicada-so-com-prova: o que cada registro que não se confere diz a `lugaresDaEntrega` (a função, sem a regra da publicada na frente): sem gitdir, .invalid, HEAD solto e a sessão fora do registro', () => {
    const sem = cena(SEM_PLANO);
    rmSync(join(registroDe(sem), 'gitdir'));
    assert.equal(lugaresDaEntrega(sem.principal, 'GM-10', null).naoConferido, true, 'sem gitdir');
    const inv = cena(SEM_PLANO);
    writeFileSync(join(registroDe(inv), 'HEAD'), 'ref: refs/heads/.invalid\n');
    assert.equal(lugaresDaEntrega(inv.principal, 'GM-10', null).naoConferido, true, '.invalid');
    const solto = cena(SEM_PLANO);
    g(solto.b, 'checkout', '-q', '--detach');
    assert.equal(lugaresDaEntrega(solto.principal, 'GM-10', null).naoConferido, true, 'HEAD solto');
    const fora = cena(SEM_PLANO);
    rmSync(registroDe(fora), { recursive: true, force: true });
    assert.equal(lugaresDaEntrega(fora.principal, 'GM-10', fora.b).naoConferido, true, 'a sessão em checkout que o registro não lista');
    const dentro = cena(SEM_PLANO);
    assert.deepEqual(lugaresDaEntrega(dentro.principal, 'GM-10', dentro.b), { lugares: [{ caminho: dentro.b, branch: 'enabler/GM-10-b', pasta: 'ausente', plano: 'ausente' }], naoConferido: false }, 'o controle: a sessão no registro, conferida');
  });

  test('publicada-so-com-prova: o registro das worktrees que não abre (sem permissão) ⇒ false', { skip: sobRoot }, () => {
    const c = cena(SEM_PLANO);
    const reg = join(c.principal, '.git', 'worktrees');
    chmodSync(reg, 0o000);
    try {
      assert.equal(PUB(c), false);
      assert.equal(lugaresDaEntrega(c.principal, 'GM-10', null).naoConferido, true, 'o registro que não abre é não conferido, nunca "sem lugar nenhum"');
    } finally { chmodSync(reg, 0o755); }
  });

  test('publicada-so-com-prova: B movido à mão (o registro aponta a pasta que não existe mais) visto da principal ⇒ false; a sessão do próprio B prova o próprio checkout e os fatos publicam', () => {
    const c = cena(SEM_PLANO);
    const novo = join(novoTmp('t13-mov-'), 'b-movida');
    renameSync(c.b, novo);
    assert.equal(PUB(c), false, 'a pasta do registro sumiu: movida ou apagada não se distingue');
    assert.equal(PUB(c, novo), true, 'a sessão de B é o candidato e não há pasta da entrega nele');
  });

  test('publicada-so-com-prova: a sessão em checkout que o registro não lista ⇒ false', () => {
    const c = cena(SEM_PLANO);
    rmSync(registroDe(c), { recursive: true, force: true });
    assert.equal(PUB(c, c.b), false);
  });

  test('publicada-so-com-prova: a worktree de uma task com a pasta da entrega (sem plano) ⇒ false; sem a pasta, true', () => {
    const c = cena({ ...SEM_PLANO, outros: [{ branch: 'wt/GM-10-T1' }] });
    mkdirSync(join(c.extras[0], '.harness', 'entregas', 'GM-10'), { recursive: true });
    assert.equal(PUB(c), false);
    assert.equal(PUB(c, c.extras[0]), false, 'e pela própria sessão da worktree');
  });

  test('publicada-so-com-prova: o checkout da sessão com a pasta da entrega ⇒ false (um checkout só, como o controle com true)', () => {
    const c = cena(SEM_PLANO);
    assert.equal(PUB(c, c.b), true, 'sem a pasta');
    mkdirSync(c.pastaB, { recursive: true });
    assert.equal(PUB(c, c.b), false, 'com a pasta');
  });

  test('publicada-so-com-prova: a pasta da entrega que não abre num checkout registrado (sem permissão) ⇒ false, nunca ausente', { skip: sobRoot }, () => {
    const c = cena({ ...SEM_PLANO, outros: [{ branch: 'wt/GM-10-T1' }] });
    mkdirSync(join(c.extras[0], '.harness', 'entregas', 'GM-10'), { recursive: true });
    chmodSync(join(c.extras[0], '.harness', 'entregas'), 0o000);
    try { assert.equal(PUB(c), false); } finally { chmodSync(join(c.extras[0], '.harness', 'entregas'), 0o755); }
  });

  test('publicada-so-com-prova: o plano ACHADO (na raiz) com todas as tasks integradas publica mesmo com um rebase parado em B e uma pasta em outra worktree: a prova só se pede sem plano achado', () => {
    const c = cena({ plano: 'raiz', emVoo: false, eventos: [...PR_DA_SPEC_R2, ...INTEGRADA('T1'), ...INTEGRADA('TR2')], outros: [{ branch: 'wt/GM-10-T1' }] });
    mkdirSync(join(c.extras[0], '.harness', 'entregas', 'GM-10'), { recursive: true });
    rebaseParado(c.b);
    assert.equal(PUB(c), true);
  });

  test('publicada-so-com-prova: sonda E da review: o rebase parado em B, a principal em main, o PR da spec mesclado, o plano na worktree da task (sessão nela) ⇒ false e o Stop dá block; em C também', () => {
    const c = cena({ plano: 'nenhum', emVoo: true, eventos: PR_DA_SPEC_R2, outros: [{ branch: 'wt/GM-10-T1' }, { branch: 'enabler/GM-10-c' }] });
    gravaPlano(c.extras[0]);
    rebaseParado(c.b);
    assert.equal(PUB(c, c.extras[0]), false);
    assert.equal(PUB(c, c.extras[1]), false, 'a sessão em C');
    assert.equal(PUB(c), false);
    const r = stop(c, { cwd: c.extras[0], projeto: c.extras[0] });
    assert.equal(r.json?.decision, 'block', `${r.stdout} ${r.stderr}`);
  });

  test('publicada-so-com-prova: sonda D da review: o plano só na worktree da task (sessão nela) e o PR mesclado ⇒ false e o Stop dá block', () => {
    const c = cena({ plano: 'nenhum', emVoo: true, eventos: PR_DA_SPEC_R2, outros: [{ branch: 'wt/GM-10-T1' }] });
    gravaPlano(c.extras[0]);
    assert.equal(PUB(c, c.extras[0]), false);
    assert.equal(PUB(c), false, 'nem pela principal');
    const r = stop(c, { cwd: c.extras[0], projeto: c.extras[0] });
    assert.equal(r.json?.decision, 'block', `${r.stdout} ${r.stderr}`);
  });

  test('publicada-so-com-prova: entrega.encerrada no diário decide sozinha, com rebase parado e plano em outra worktree', () => {
    const c = cena({ plano: 'nenhum', emVoo: false, eventos: ENCERRADA, outros: [{ branch: 'wt/GM-10-T1' }] });
    gravaPlano(c.extras[0]);
    rebaseParado(c.b);
    assert.equal(PUB(c), true);
  });
});

describe('publicada-olha-os-outros-checkouts: a prova única (emenda 11)', () => {
  const sobRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const FECHADO = { entrega: 'GM-10', tasks: [T('T1')] };
  const ESTADOS = ['ausente', 'invalido', 'fechado', 'aberto'];
  const EVENTOS = [...PR_DA_SPEC_R2, ['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA_S9 }], ...INTEGRADA('T1').slice(1)];
  const poe = (raiz, estado, aberto) => {
    const pasta = join(raiz, '.harness', 'entregas', 'GM-10');
    rmSync(join(pasta, 'plano.json'), { force: true });
    if (estado === 'ausente') return;
    mkdirSync(pasta, { recursive: true });
    writeFileSync(join(pasta, 'plano.json'), estado === 'invalido' ? '{quebrado' : JSON.stringify(estado === 'fechado' ? FECHADO : aberto));
  };
  const montar = (naEntrega, raiz, outro) => {
    const c = cena({ plano: 'nenhum', emVoo: false, eventos: EVENTOS, principalNaEntrega: naEntrega, outros: [{ branch: 'wt/GM-10-T1' }] });
    poe(c.principal, raiz, PLANO_R);
    poe(c.b, outro, PLANO_B);
    return c;
  };

  for (const naEntrega of [false, true]) for (const raiz of ESTADOS) for (const outro of ESTADOS) {
    // a regra, escrita da spec: true só sem task aberta em nenhum e sem inválido fora da raiz
    const publicada = raiz !== 'aberto' && outro !== 'aberto' && outro !== 'invalido';
    test(`publicada-olha-os-outros-checkouts: principal ${naEntrega ? 'na entrega' : 'em main'}, raiz ${raiz}, B ${outro} ⇒ ${publicada}, vista da principal, de B e da worktree de task`, () => {
      const c = montar(naEntrega, raiz, outro);
      for (const [sessao, dir] of [['principal', c.principal], ['B', c.b], ['wt', c.extras[0]]]) assert.equal(PUB(c, dir), publicada, sessao);
      if (raiz === 'aberto') return; // a raiz aberta já impedia antes: o Stop e o relógio dela têm cena própria
      const s = stop(c);
      if (publicada) { mudo(s); return; }
      // o que só o plano de B impede: o Stop da sessão em B fala, e o relógio fala com plano ou aviso a dizer
      const dito = `${s.json?.reason ?? ''} ${s.json?.systemMessage ?? ''}`;
      const semPlanoNaRaiz = naEntrega ? /não está na raiz principal: nenhum plano lido/ : outro === 'aberto' ? /despache TB2/ : /não é JSON válido/;
      assert.match(dito, raiz === 'ausente' ? semPlanoNaRaiz : raiz === 'invalido' ? /não é JSON válido/ : /aprendizado pendente: fechamento/);
      const rel = relogio(c).json.linhas.join(' ');
      if (raiz === 'fechado') assert.match(rel, /há ação pronta: aprender/);
      else if (raiz === 'ausente' && (naEntrega || outro === 'aberto')) assert.match(rel, naEntrega ? /nenhum plano lido/ : /despachar TB2/);
      else assert.equal(rel, '', 'plano lido inválido: o relógio cala e o Stop diz, como a 2.9.0');
    });
  }

  test('publicada-olha-os-outros-checkouts: cada forma de plano que não valida impede em B e na worktree de task, e na raiz vale como lista vazia', () => {
    const formas = { vazio: '', 'marcas de conflito': `<<<<<<< HEAD\n${JSON.stringify(FECHADO)}\n=======\n{}\n>>>>>>> x\n`, 'fora do esquema': '{"entrega":"GM-10"}' };
    for (const [forma, texto] of Object.entries(formas)) {
      const c = montar(false, 'fechado', 'ausente');
      const grava = (raiz) => { mkdirSync(join(raiz, '.harness', 'entregas', 'GM-10'), { recursive: true }); writeFileSync(join(raiz, '.harness', 'entregas', 'GM-10', 'plano.json'), texto); };
      grava(c.principal);
      assert.equal(PUB(c), true, `${forma} na raiz`);
      grava(c.b);
      assert.equal(PUB(c), false, `${forma} em B`);
      rmSync(join(c.pastaB, 'plano.json'));
      assert.equal(PUB(c), true, 'o controle: sem o de B');
      grava(c.extras[0]);
      assert.equal(PUB(c), false, `${forma} na worktree de task`);
    }
  });

  test('publicada-olha-os-outros-checkouts: o plano que existe em B e não abre, ou cujo caminho não se confere, impede', { skip: sobRoot }, () => {
    const c = montar(false, 'fechado', 'fechado');
    assert.equal(PUB(c), true, 'o controle');
    chmodSync(join(c.pastaB, 'plano.json'), 0o000);
    assert.equal(PUB(c), false, 'o arquivo sem permissão');
    chmodSync(join(c.pastaB, 'plano.json'), 0o644);
    chmodSync(c.pastaB, 0o000);
    try { assert.equal(PUB(c), false, 'a pasta sem permissão'); } finally { chmodSync(c.pastaB, 0o755); }
  });

  test('publicada-olha-os-outros-checkouts: o plano aberto do checkout da sessão conta mesmo quando o registro aponta para a pasta antiga dele', () => {
    const c = montar(false, 'fechado', 'aberto');
    const novo = join(novoTmp('t13-mov-'), 'b-movida');
    renameSync(c.b, novo);
    assert.equal(PUB(c, novo), false, 'a sessão está nele');
    assert.equal(PUB(c), true, 'vista da principal ninguém o acha (limite declarado: checkout movido à mão)');
  });

  test('publicada-olha-os-outros-checkouts: com plano lido e fechado a dúvida não pesa: 2 checkouts da entrega, e raiz inválida com registro não conferido', () => {
    const dois = cena({ plano: 'nenhum', emVoo: false, eventos: EVENTOS, outros: [{ branch: 'enabler/GM-10-c' }] });
    assert.equal(PUB(dois), false, 'o controle: sem plano em lugar nenhum a dúvida vale');
    poe(dois.b, 'fechado');
    assert.equal(PUB(dois), true);
    const c = montar(false, 'invalido', 'ausente');
    g(c.b, 'checkout', '-q', '--detach');
    assert.equal(PUB(c), true, 'raiz inválida vale como lista vazia, não como plano ausente');
  });

  test('publicada-olha-os-outros-checkouts: entrega.encerrada decide antes da prova, com o plano da raiz ilegível e o de B inválido', () => {
    const c = cena({ plano: 'nenhum', emVoo: false, eventos: ENCERRADA });
    symlinkSync('plano.json', join(c.pastaPrincipal, 'plano.json'));
    poe(c.b, 'invalido');
    assert.equal(PUB(c), true);
  });
});

describe('invariante B: o Stop e o relógio nunca mudos com o plano noutro checkout', () => {
  const sobRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const comReftable = { skip: !reftableDisponivel() && 'o git desta máquina não faz repositório reftable' };
  const AVISO = /o plano da entrega GM-10 não está na raiz principal: nenhum plano lido; abra a sessão nesse checkout ou leve o plano à raiz principal \(está em /;

  test('plano-em-outro-checkout: o plano só na worktree de uma task (a principal na entrega, a sessão nela) ⇒ o Stop e o relógio avisam onde ele está', () => {
    const c = cena({ plano: 'nenhum', principalNaEntrega: true, outros: [{ branch: 'wt/GM-10-T1' }] });
    gravaPlano(c.extras[0]);
    const r = stop(c, { cwd: c.principal, projeto: c.principal });
    assert.equal(r.json?.decision, undefined, r.stdout);
    assert.match(r.json?.systemMessage ?? '', AVISO);
    assert.match(r.json.systemMessage, /wt\/GM-10-T1/, 'diz em que branch está');
    const rl = relogio(c, { cwd: c.principal, projeto: c.principal }).json;
    assert.match(rl?.linhas?.join('\n') ?? '', AVISO);
  });

  test('plano-em-outro-checkout: o plano em 2 outros checkouts (B e a worktree de uma task) ⇒ o aviso lista os dois, na ordem do registro, separados por ponto e vírgula', () => {
    const c = cena({ plano: 'sec', principalNaEntrega: true, outros: [{ branch: 'wt/GM-10-T1' }] });
    gravaPlano(c.extras[0]);
    const m = stop(c, { cwd: c.principal, projeto: c.principal }).json?.systemMessage ?? '';
    assert.match(m, /\(está em [^;]*\/b em enabler\/GM-10-b; [^;]*\/x em wt\/GM-10-T1\)/);
  });

  test('plano-em-outro-checkout: em reftable (o HEAD da principal não diz a branch) o plano só em B também avisa, Stop e relógio', comReftable, () => {
    const c = cena({ plano: 'sec', principalNaEntrega: true, reftable: true });
    const r = stop(c);
    assert.equal(r.json?.decision, undefined, r.stdout);
    assert.match(r.json?.systemMessage ?? '', AVISO);
    assert.match(relogio(c).json?.linhas?.join('\n') ?? '', AVISO);
  });

  test('plano-em-outro-checkout: com 2 checkouts da entrega e o plano só no outro (C) o aviso das duas coisas sai: a lista dos checkouts e onde está o plano', () => {
    const c = cena({ plano: 'nenhum', outros: [{ branch: 'enabler/GM-10-c' }] });
    gravaPlano(c.extras[0]);
    const m = stop(c).json?.systemMessage ?? '';
    assert.match(m, /está em 2 checkouts/);
    assert.match(m, AVISO);
  });

  test('plano-em-outro-checkout: com caminhos de mais de 100 letras o corte do texto não come o que fazer nem o caminho inteiro de onde está o plano, no Stop e no relógio', () => {
    const c = cena({ plano: 'nenhum' });
    // o caminho inteiro com cerca de 350 letras, em qualquer TMPDIR: o aviso até o fim dele passa de 500 e não chega a 600
    const base = realpathSync(novoTmp('t13-l-'));
    const falta = Math.max(20, 350 - base.length);
    const longe = join(base, 'p'.repeat(falta >> 1), 'q'.repeat(falta - (falta >> 1)), 'c');
    g(c.principal, 'worktree', 'add', '-q', '-b', 'enabler/GM-10-c', longe);
    gravaPlano(longe);
    const inteiro = `abra a sessão nesse checkout ou leve o plano à raiz principal (está em ${realpathSync(longe)} em enabler/GM-10-c)`;
    const doStop = stop(c).json?.systemMessage ?? '';
    const doRelogio = relogio(c).json?.linhas?.join('\n') ?? '';
    for (const texto of [doStop, doRelogio]) {
      assert.ok(texto.includes(inteiro), texto);
      assert.match(texto, /\); a entrega GM-10 está em 2 checkouts/, 'a lista vem depois');
    }
  });

  test('plano-em-outro-checkout: a sessão na worktree de task (wt/) lê o próprio checkout, como a 2.9.0: sem plano nele o Stop segue mudo, mesmo com o plano em B', () => {
    const c = cena({ plano: 'sec', principalNaEntrega: true, outros: [{ branch: 'wt/GM-10-T1' }] });
    mudo(stop(c, { cwd: c.extras[0], projeto: c.extras[0] }));
  });

  test('plano-em-outro-checkout: sem plano em lugar nenhum o Stop segue mudo (nada a avisar)', () => {
    const c = cena({ plano: 'nenhum', principalNaEntrega: true, outros: [{ branch: 'wt/GM-10-T1' }] });
    mudo(stop(c, { cwd: c.principal, projeto: c.principal }));
    assert.deepEqual(relogio(c, { cwd: c.principal, projeto: c.principal }).json?.linhas ?? [], []);
  });

  test('plano-em-outro-checkout: o plano que existe mas a pasta dele não abre (sem permissão) conta como existente: o aviso sai (ilegível nunca é ausente)', { skip: sobRoot }, () => {
    const c = cena({ plano: 'sec', principalNaEntrega: true });
    const pastas = join(c.b, '.harness', 'entregas');
    chmodSync(pastas, 0o000);
    try { assert.match(stop(c, { cwd: c.principal, projeto: c.principal }).json?.systemMessage ?? '', AVISO); } finally { chmodSync(pastas, 0o755); }
  });

});

// ───────────────────────────────────────────────────────────────────────────── c2 r1: a matriz de formas (principal × secundários × sessão × plano × estado de B × formato × PR da spec)

describe('matriz de formas: A e B valem em cada combinação, com a decisão da 2.9.0 ao lado', () => {
  const reftableOk = reftableDisponivel();
  /** o que cada diferença contra a 2.9.0 tem por regra; diferença sem nome aqui reprova o teste final */
  const REGRA = {
    'decide|mudo': 'REQ-PAR-1: o plano do checkout da entrega, não o do checkout da sessão',
    'aviso|mudo': 'B: o plano está noutro checkout e o Stop avisa em vez de calar',
    'aviso|decide': 'B + linha 1: a raiz principal é a pasta e, sem plano nela, o Stop avisa em vez de decidir',
    'aviso|mudo|varios': 'Sombra caso 2: 2 checkouts da entrega e a raiz sem plano é dúvida, o Stop avisa a lista e nunca cala',
    'pub:false|true': 'A: sem prova de que não há outro lugar com o plano, a entrega não é publicada',
    'pub:true|false': 'REQ-PAR-1: o diário é o da raiz principal, que a sessão de um checkout secundário não tem',
  };
  const linhas = [];

  const PLANOS = ['raiz', 'B', 'wt', 'nenhum', 'nenhum+wt'];
  const formas = [];
  for (const formato of ['files', 'reftable']) for (const principal of ['entrega', 'main', 'solto']) for (const nSec of [0, 1, 2]) for (const plano of PLANOS) for (const bEstado of ['normal', 'rebase', 'movido']) {
    const f = { formato, principal, nSec, plano, bEstado };
    f.nome = `formato=${formato} principal=${principal} secundarios=${nSec} plano=${plano} B=${bEstado}`;
    f.pular = null;
    if (formato === 'reftable' && !reftableOk) f.pular = 'o git desta máquina não faz repositório reftable';
    else if (formato === 'reftable' && principal === 'solto') f.pular = 'não rodada aqui: em reftable o HEAD solto da principal também sai refs/heads/.invalid, então cai na regra do principal não provado, a das formas reftable que rodam';
    else if (plano === 'B' && nSec < 1) f.pular = 'impossível: o plano em B exige um secundário';
    else if (bEstado !== 'normal' && nSec < 1) f.pular = 'impossível: sem secundário não há estado de B';
    else if (bEstado !== 'normal' && !['B', 'nenhum', 'nenhum+wt'].includes(plano)) f.pular = 'equivalente: o estado de B só pesa onde o plano está nele ou em lugar nenhum';
    else if (nSec === 2 && (bEstado !== 'normal' || plano.endsWith('wt'))) f.pular = 'não rodada aqui: o estado de B pesa (movido ou em rebase, só C conta e vale a regra de 1 secundário), e as formas de 1 secundário já a rodam';
    else if (nSec === 2 && principal === 'solto') f.pular = 'equivalente: com 2 secundários a principal solta e a principal em main dão a mesma regra';
    else if (formato === 'reftable' && bEstado === 'rebase') f.pular = 'equivalente: em reftable o registro de B já não diz a branch, com ou sem rebase parado';
    formas.push(f);
  }

  /** Monta o repositório da forma uma vez (as sessões e o estado do PR da spec reaproveitam). */
  function montar(f) {
    const formato = process.env.GIT_DEFAULT_REF_FORMAT;
    if (f.formato === 'reftable') process.env.GIT_DEFAULT_REF_FORMAT = 'reftable';
    let amb;
    try { amb = ambiente({ branch: 'main', plano: null, config: ONBOARDING }); } finally { if (formato === undefined) delete process.env.GIT_DEFAULT_REF_FORMAT; else process.env.GIT_DEFAULT_REF_FORMAT = formato; }
    if (f.principal === 'entrega') g(amb.dir, 'checkout', '-q', '-b', 'enabler/GM-10-a');
    if (f.principal === 'solto') g(amb.dir, 'checkout', '-q', '--detach');
    const novo = (branch) => { const d = join(novoTmp('t13-m-'), 'x'); g(amb.dir, 'worktree', 'add', '-q', '-b', branch, d); return d; };
    const b = f.nSec >= 1 ? novo('enabler/GM-10-b') : null;
    if (f.nSec >= 2) novo('enabler/GM-10-c');
    const w = f.plano.endsWith('wt') ? novo('wt/GM-10-T1') : null;
    if (f.plano === 'raiz') gravaPlano(amb.dir, PLANO_R);
    if (f.plano === 'B') gravaPlano(b, PLANO_B);
    if (f.plano === 'wt') gravaPlano(w);
    amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA_S9 }]]);
    let bDir = b;
    if (f.bEstado === 'rebase') rebaseParado(b);
    if (f.bEstado === 'movido') { bDir = join(novoTmp('t13-mov-'), 'b-movida'); renameSync(b, bDir); }
    const sessoes = [];
    if (f.principal === 'entrega') sessoes.push(['principal', amb.dir]);
    if (bDir !== null) sessoes.push(['B', bDir]);
    if (w !== null) sessoes.push(['wt', w]);
    return { amb, sessoes };
  }

  /** O que o plano e a publicada devem ser nesta forma e sessão, escrito da forma e não do código (as regras A e B, uma a uma). `v290` e `pub290` são calculadas da regra da 2.9.0 (ela lê só o checkout da sessão), não medidas com ela. */
  function esperado(f, sess, merged) {
    const registrados = f.nSec + (f.plano.endsWith('wt') ? 1 : 0);
    const naoConferido = (f.formato === 'reftable' && registrados > 0) || f.bEstado === 'rebase' || (f.bEstado === 'movido' && sess !== 'B');
    const planoVisivel = f.plano === 'raiz' || f.plano === 'wt' || (f.plano === 'B' && (f.bEstado !== 'movido' || sess === 'B'));
    const publicada = merged && f.plano.startsWith('nenhum') && !naoConferido && f.nSec < 2;
    const proprio = (sess === 'principal' && f.plano === 'raiz') || (sess === 'B' && f.plano === 'B') || (sess === 'wt' && f.plano === 'wt');
    // o Stop e o relógio de uma sessão de B em HEAD solto (rebase parado) não têm branch: seguem mudos como a 2.9.0; a sessão da worktree de task lê o próprio checkout
    const semBranch = sess === 'B' && f.bEstado === 'rebase';
    // 2 checkouts da entrega, a principal fora dela e a raiz sem plano: dúvida, o Stop avisa a lista dos checkouts mesmo sem plano em lugar nenhum
    const varios = sess !== 'wt' && f.nSec >= 2 && f.principal !== 'entrega' && f.plano !== 'raiz';
    const naoMudo = !publicada && !semBranch && (sess === 'wt' ? f.plano === 'wt' : planoVisivel || varios);
    return { publicada, naoMudo, varios: varios && !planoVisivel, v290: proprio && !semBranch, pub290: merged && sess === 'principal' && !proprio };
  }

  for (const f of formas) {
    test(`matriz: ${f.nome}`, { skip: f.pular ?? false }, () => {
      const { amb, sessoes } = montar(f);
      const naoMescladas = sessoes.map(([sess, dir]) => [sess, entregaPublicada(dir, 'GM-10', 'S1')]);
      for (const [sess, pub] of naoMescladas) assert.equal(pub, false, `${f.nome} sessão=${sess}: sem o PR da spec mesclado nada é publicado`);
      amb.semear(PR_DA_SPEC_R2);
      // o diário da raiz principal volta ao que era antes de cada sessão: o que o Stop e o relógio de uma gravam (donos, paradas) não muda a leitura da outra
      const dirDiario = join(amb.dir, '.harness', 'entregas', 'GM-10');
      const foto = new Map(readdirSync(dirDiario).filter((n) => /^events\..+\.jsonl$/.test(n)).map((n) => [n, readFileSync(join(dirDiario, n), 'utf8')]));
      const restaura = () => {
        rmSync(join(amb.dir, '.harness', 'contexto'), { recursive: true, force: true }); // as fichas e a batida do relógio moram na raiz principal
        for (const n of readdirSync(dirDiario)) if (/^events\..+\.jsonl$/.test(n) && !foto.has(n)) rmSync(join(dirDiario, n));
        for (const [n, texto] of foto) writeFileSync(join(dirDiario, n), texto);
      };
      for (const [sess, dir] of sessoes) {
        restaura();
        const e = esperado(f, sess, true);
        const cx = { amb };
        const pub = entregaPublicada(dir, 'GM-10', 'S1');
        // cada sessão tem o seu estado (fichas do relógio, memória de avisos): a de uma não cala a da outra
        const estado = { GABARITO_ESTADO_DIR: join(novoTmp('t13-est-'), 'estado') };
        const s = stop(cx, { cwd: dir, projeto: dir, extra: estado });
        const id = `${f.nome} sessão=${sess}`;
        assert.equal(pub, e.publicada, `${id}: publicada`);
        assert.equal(s.rc, 0, `${id}: ${s.stderr}`);
        const kind = s.stdout === '' ? 'mudo' : s.json?.decision === 'block' ? 'decide' : 'aviso';
        assert.equal(kind !== 'mudo', e.naoMudo, `${id}: o Stop ${kind}, esperava ${e.naoMudo ? 'falar' : 'calar'} (${s.stdout.slice(0, 200)})`);
        if (sess !== 'wt') {
          const rl = relogio(cx, { cwd: dir, projeto: dir, extra: estado }).json;
          assert.equal((rl?.linhas?.length ?? 0) > 0, e.naoMudo, `${id}: o relógio ${JSON.stringify(rl?.linhas ?? null).slice(0, 200)}, esperava ${e.naoMudo ? 'falar' : 'calar'}`);
        }
        const v290 = e.v290 ? 'decide' : 'mudo';
        linhas.push({ id, difs: [{ k: `${kind}|${v290}${kind === 'aviso' && e.varios ? '|varios' : ''}`, igual: kind === v290 }, { k: `pub:${pub}|${e.pub290}`, igual: pub === e.pub290 }] });
      }
    });
  }

  test('matriz: cada diferença contra a 2.9.0 tem o nome da regra que a explica, e nenhuma é calar onde a 2.9.0 decidia', (t) => {
    const comRegra = new Map();
    const semRegra = [];
    for (const l of linhas) {
      for (const { k, igual } of l.difs) {
        if (igual) continue;
        if (REGRA[k] === undefined) semRegra.push(`${l.id}: ${k}`); else comRegra.set(REGRA[k], (comRegra.get(REGRA[k]) ?? 0) + 1);
      }
    }
    t.diagnostic(`${linhas.length} sessões; diferenças por regra: ${JSON.stringify([...comRegra])}`);
    assert.deepEqual(semRegra, [], 'diferença contra a 2.9.0 sem regra');
  });
});

describe('invariante B: os erros de leitura da pasta escolhida', () => {
  const sobRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const AVISO = /o plano da entrega GM-10 não está na raiz principal: nenhum plano lido; abra a sessão nesse checkout ou leve o plano à raiz principal \(está em /;

  test('plano-em-outro-checkout: a pasta escolhida que é um arquivo (ENOTDIR) conta como sem plano: o aviso do plano de B sai', () => {
    const c = cena({ plano: 'sec', principalNaEntrega: true });
    rmSync(c.pastaPrincipal, { recursive: true, force: true });
    writeFileSync(c.pastaPrincipal, 'não é pasta');
    assert.match(stop(c, { cwd: c.principal, projeto: c.principal }).json?.systemMessage ?? '', AVISO);
  });

  test('plano-em-outro-checkout: o checkout da entrega que não se leu (a pasta da entrega da principal sem permissão, vista da sessão de B) segue dizendo que não se leu, sem o aviso do plano', { skip: sobRoot }, () => {
    const c = cena({ plano: 'sec' });
    const pastas = join(c.principal, '.harness', 'entregas');
    chmodSync(pastas, 0o000);
    try {
      const m = stop(c).json?.systemMessage ?? '';
      assert.match(m, /Loop: o checkout da entrega GM-10 não se leu \(o ponteiro da worktree ou o registro do git está ilegível\); nada decidido/);
      assert.doesNotMatch(m, AVISO);
    } finally { chmodSync(pastas, 0o755); }
  });
});

describe('c2 r1: o que ficou sem observável depois das invariantes', () => {
  const sobRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const comReftable = { skip: !reftableDisponivel() && 'o git desta máquina não faz repositório reftable' };
  const AVISO = /o plano da entrega GM-10 não está na raiz principal: nenhum plano lido; abra a sessão nesse checkout ou leve o plano à raiz principal \(está em /;

  test('prazo-do-git-por-pergunta: o gasto de 1,4 s ainda deixa prazo para a 1 pergunta do plano só em B (a lista dos checkouts) e o git acha B; com o plano nos dois (4 perguntas) o mesmo gasto não deixa e o git não se pergunta', comReftable, async () => {
    const be = await import('../lib/base-entrega.mjs');
    const { ondeLerAEntrega } = await import('../scripts/stop-loop.mjs');
    try {
      const so = cena({ plano: 'sec', reftable: true, outros: [{ branch: 'wt/GM-10-T1' }] });
      const lido = await ondeLerAEntrega(so.b, 'GM-10', 'enabler/GM-10-b', Date.now() - 1400);
      assert.equal(lido.ambiguo, false, lido.aviso ?? '');
      assert.equal(realpathSync(lido.dirPlano), realpathSync(so.pastaB), 'o git achou o plano de B');
      const dois = cena({ plano: 'ambos', reftable: true, outros: [{ branch: 'wt/GM-10-T1' }] });
      const l2 = await ondeLerAEntrega(dois.b, 'GM-10', 'enabler/GM-10-b', Date.now() - 1400);
      assert.match(l2.aviso ?? '', /o git está lento: não consegui conferir em que checkout está o plano da entrega, leio o da raiz/);
      assert.equal(realpathSync(l2.dirPlano), realpathSync(dois.pastaPrincipal), 'sem prazo vale a raiz');
    } finally { be.esquecerWorktrees(); }
  });

  test('varios-sem-plano-em-lugar-nenhum: 2 checkouts da entrega e plano em lugar nenhum ⇒ o Stop e o relógio avisam a lista (a dúvida da Sombra, nunca mudos), files e reftable', () => {
    const c = doisCheckouts({ plano: 'nenhum' });
    const m = stop(c).json?.systemMessage ?? '';
    assert.match(m, /está em 2 checkouts/);
    assert.match(m, /nenhum plano lido, nada decidido/);
    assert.match(relogio(c).json?.linhas?.join('\n') ?? '', /está em 2 checkouts/);
  });

  test('varios-sem-plano-em-lugar-nenhum: o mesmo em reftable (o git diz os 2 checkouts)', comReftable, () => {
    const c = doisCheckouts({ plano: 'nenhum', reftable: true });
    const m = stop(c).json?.systemMessage ?? '';
    assert.match(m, /está em 2 checkouts/);
    assert.match(m, /nenhum plano lido, nada decidido/);
  });

  test('git-parado-sem-plano-em-lugar-nenhum: reftable com o git parado e plano em lugar nenhum ⇒ o Stop diz a causa e não decide (nunca mudo, dentro do prazo do hook)', comReftable, () => {
    const c = cena({ plano: 'nenhum', emVoo: false, reftable: true, outros: [{ branch: 'wt/GM-10-T1' }] });
    const bin = gitFalso({ registro: novoRegistro(), trava: ['worktree'] });
    const r = stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` }, timeout: 4800 });
    assert.equal(r.rc, 0, `o Stop não acabou no prazo: ${r.stderr}`);
    assert.match(r.json?.systemMessage ?? '', /git worktree list falhou/);
    assert.match(r.json.systemMessage, /nenhum plano lido, nada decidido/);
  });

  test('publicada-so-com-prova: o plano da raiz que existe e não se lê (um elo que volta a si mesmo) não publica a entrega, mesmo com o PR da spec mesclado e nenhum outro lugar', () => {
    const c = cena({ plano: 'nenhum', emVoo: false, eventos: PR_DA_SPEC_R2 });
    assert.equal(PUB(c), true, 'o controle: sem o elo os fatos publicam');
    symlinkSync('plano.json', join(c.pastaPrincipal, 'plano.json'));
    assert.equal(PUB(c), false);
    assert.equal(PUB(c, c.b), false, 'nem pela sessão de B');
  });

  test('plano-em-outro-checkout: a pasta escolhida cujo plano não se lê (um elo que volta a si mesmo, ELOOP) segue "ilegível": o Stop e o relógio não o tratam como sem plano nem avisam o plano de B', () => {
    const c = cena({ plano: 'ambos', principalNaEntrega: true });
    rmSync(join(c.pastaPrincipal, 'plano.json'));
    symlinkSync('plano.json', join(c.pastaPrincipal, 'plano.json'));
    const m = stop(c, { cwd: c.principal, projeto: c.principal }).json?.systemMessage ?? '';
    assert.match(m, /plano\.json da entrega GM-10 ilegível \(ELOOP\); nada decidido/);
    assert.doesNotMatch(m, AVISO);
    assert.doesNotMatch(relogio(c, { cwd: c.principal, projeto: c.principal }).json?.linhas?.join('\n') ?? '', AVISO, 'o relógio segue calado: o plano da pasta escolhida existe e não abre');
  });
});

// ───────────────────────────────────────────────────────────────────────────── c3 r1: o plano escolhido fechado e outro lugar com plano que ainda conta

describe('stop-e-relogio-dizem-o-plano-aberto-em-outro-checkout', () => {
  const N = 'stop-e-relogio-dizem-o-plano-aberto-em-outro-checkout';
  const sobRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const FECHADO = { entrega: 'GM-10', tasks: [T('T1')] };
  const AVISO = /há outro plano da entrega GM-10 que ainda conta: /;
  const FAZER = 'traga as tasks dele para o plano lido ou conserte-o; se é cópia velha, tire-a ou encerre a entrega (está em ';
  const VELHA = 1700000000;
  const NOVA = 1800000000;
  const grava = (raiz, conteudo) => {
    mkdirSync(join(raiz, '.harness', 'entregas', 'GM-10'), { recursive: true });
    writeFileSync(join(raiz, '.harness', 'entregas', 'GM-10', 'plano.json'), typeof conteudo === 'string' ? conteudo : JSON.stringify(conteudo));
  };
  /** Eventos no diário da raiz principal, sem o fechar automático de `semear`: o aprendizado fica pendente até `fecha`. */
  const anota = (c, lista) => {
    let n = eventosEm(c.pastaPrincipal).length;
    for (const [tipo, dados] of lista) {
      n += 1;
      const r = diario.append(c.pastaPrincipal, 'loop', { ts: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados });
      assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
    }
  };
  const T1_INTEGRADA = [['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA_S9 }], ...INTEGRADA('T1').slice(1)];
  const fecha = (c) => assert.ok(fecharPendenciasNoDiario(c.pastaPrincipal, FECHADO) > 0, 'havia aprendizado a fechar');
  /** A cena da falha: a T1 integrada, o aprendizado fechado, `raiz` e `b` os planos (`null`: nenhum). */
  const cenaFechada = ({ raiz = FECHADO, b = PLANO_B, principalNaEntrega = true, outros = [], datas = null } = {}) => {
    const c = cena({ plano: 'nenhum', emVoo: false, principalNaEntrega, outros });
    if (raiz !== null) grava(c.principal, raiz);
    if (b !== null) grava(c.b, b);
    if (datas !== null) for (const [r, p, d] of [[c.principal, raiz, datas[0]], [c.b, b, datas[1]]]) if (p !== null) commitaPlano(r, d);
    anota(c, T1_INTEGRADA);
    fecha(c);
    return c;
  };
  const aqui = (c, dir) => ({ cwd: dir, projeto: dir });
  /** O relógio com a memória das fichas zerada: cada leitura abre o turno que tiver a abrir. */
  const relogioNovo = (c, dir) => {
    rmSync(join(c.principal, '.harness', 'contexto'), { recursive: true, force: true });
    rmSync(join(dir, '.harness', 'contexto'), { recursive: true, force: true });
    const r = relogio(c, aqui(c, dir));
    assert.equal(r.rc, 0, r.stderr);
    return r.json.linhas.join('\n');
  };
  const msgDe = (s) => s.json?.systemMessage ?? '';
  /** O aviso antes do corte do texto (que depende do tamanho do TMPDIR), lido da mesma função que o Stop e o relógio usam. */
  const avisoInteiro = async (dir, branch = 'enabler/GM-10-b') => (await import('../scripts/stop-loop.mjs')).ondeLerAEntrega(dir, 'GM-10', branch).then((r) => r.aviso);
  const vezes = (texto, trecho) => texto.split(trecho).length - 1;

  // a tabela de casos-t13.md com o escolhido fechado: principal × outro × sessão × aprendizado × PR da spec, a regra escrita da forma e não do código
  for (const principal of ['na entrega', 'em main, raiz nova', 'em main, B novo']) for (const outro of ['aberto', 'invalido', 'fechado', 'ausente']) {
    const bEscolhido = principal === 'em main, B novo';
    const conta = outro === 'aberto' || (outro === 'invalido' && !bEscolhido); // inválido NA raiz vale como lista vazia (DT1 da GM-21)
    test(`${N}: principal ${principal}, escolhido fechado, outro ${outro} ⇒ ${conta ? 'aviso nos dois, com aprender e com concluir, PR da spec mesclada ou não' : 'nenhum aviso; publicada segue muda'}`, () => {
      const c = cena({ plano: 'nenhum', emVoo: false, principalNaEntrega: principal === 'na entrega' });
      const doOutro = { aberto: bEscolhido ? PLANO_R : PLANO_B, invalido: '{quebrado', fechado: FECHADO }[outro];
      const [escolhida, outra] = bEscolhido ? [c.b, c.principal] : [c.principal, c.b];
      grava(escolhida, FECHADO);
      commitaPlano(escolhida, NOVA);
      if (doOutro !== undefined) { grava(outra, doOutro); commitaPlano(outra, VELHA); }
      anota(c, T1_INTEGRADA);
      const sessoes = principal === 'na entrega' ? [c.b, c.principal] : [c.b];
      const conferir = (fase, acao) => {
        for (const dir of sessoes) {
          const id = `${fase}, sessão ${dir === c.b ? 'B' : 'principal'}`;
          const s = stop(c, aqui(c, dir));
          const rl = relogioNovo(c, dir);
          if (acao === null) { mudo(s); assert.equal(rl, '', id); continue; }
          assert.equal(s.json?.decision === 'block', acao === 'aprender' && s.json !== null && /aprendizado pendente/.test(s.json.reason ?? ''), id);
          if (conta) assert.match(msgDe(s), AVISO, id); else assert.doesNotMatch(s.stdout, AVISO, id);
          if (acao === 'concluir' && !conta) mudo(s);
          assert.match(rl, new RegExp(`há ação pronta: ${acao}\\.`), id);
          assert.equal(AVISO.test(rl), conta, `${id}: ${rl}`);
        }
      };
      conferir('aprendizado pendente', 'aprender');
      fecha(c);
      conferir('aprendizado fechado', 'concluir');
      anota(c, PR_DA_SPEC_R2);
      assert.equal(PUB(c), !conta);
      conferir('PR da spec mesclada', conta ? 'concluir' : null);
    });
  }

  test(`${N}: com o plano escolhido aberto nada muda: a decisão é a dele, sem o aviso, com o outro aberto e com o outro inválido`, () => {
    for (const b of [PLANO_B, '{quebrado']) {
      const c = cena({ plano: 'raiz', emVoo: false, principalNaEntrega: true });
      grava(c.b, b);
      anota(c, T1_INTEGRADA);
      const s = stop(c);
      assert.match(s.json.reason, /despache TR2/);
      assert.doesNotMatch(msgDe(s), AVISO);
      assert.doesNotMatch(relogioNovo(c, c.b), AVISO);
    }
  });

  test(`${N}: o texto diz o que fazer, onde está, em que branch, por que conta e qual plano foi lido, no Stop e na linha do relógio`, () => {
    const c = cenaFechada();
    const [raiz, b] = [realpathSync(c.principal), realpathSync(c.b)];
    const texto = `há outro plano da entrega GM-10 que ainda conta: ${FAZER}${b} em enabler/GM-10-b: task aberta TB2); plano lido, sem task aberta: o de ${raiz}`;
    const s = stop(c, aqui(c, c.principal));
    assert.equal(msgDe(s).replace(c.principal, raiz), texto);
    assert.equal(s.json.decision, undefined, 'aviso, nunca block');
    assert.equal(relogioNovo(c, c.principal).split('\n').at(-1).replace(c.principal, raiz), texto);
  });

  test(`${N}: vários outros lugares saem todos, cada um com o motivo dele: B aberto e a worktree de task com plano inválido`, () => {
    const c = cenaFechada({ outros: [{ branch: 'wt/GM-10-T1' }] });
    grava(c.extras[0], '{quebrado');
    const m = msgDe(stop(c, aqui(c, c.principal)));
    assert.match(m, /\/b em enabler\/GM-10-b: task aberta TB2; [^;]*\/x em wt\/GM-10-T1: plano inválido\)/);
  });

  test(`${N}: a raiz aberta com B escolhido é dita como raiz principal, e o plano lido é o de B`, () => {
    const c = cenaFechada({ principalNaEntrega: false, raiz: PLANO_R, b: FECHADO, datas: [VELHA, NOVA] });
    const m = msgDe(stop(c));
    assert.ok(m.includes(`${realpathSync(c.principal)} (raiz principal): task aberta TR2)`), m);
    assert.match(m, /plano lido, sem task aberta: o de [^;]*\/b$/);
  });

  test(`${N}: checkout em HEAD solto não tem branch a dizer`, () => {
    const c = cenaFechada();
    g(c.b, 'checkout', '-q', '--detach');
    assert.match(msgDe(stop(c, aqui(c, c.principal))), /\/b: task aberta TB2\)/);
  });

  test(`${N}: mais de 6 tasks abertas saem contadas`, () => {
    const c = cenaFechada({ b: { entrega: 'GM-10', tasks: ['T1', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8'].map(T) } });
    assert.match(msgDe(stop(c, aqui(c, c.principal))), /: task aberta A1, A2, A3, A4, A5, A6 e mais 2\)/);
    const seis = cenaFechada({ b: { entrega: 'GM-10', tasks: ['T1', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map(T) } });
    assert.match(msgDe(stop(seis, aqui(seis, seis.principal))), /: task aberta A1, A2, A3, A4, A5, A6\)/);
  });

  test(`${N}: task adiada ou cortada no outro plano não conta como aberta`, () => {
    const c = cenaFechada({ b: { entrega: 'GM-10', tasks: [T('T1'), T('TB2'), T('TB3')] } });
    anota(c, [['task.fora', { task: 'TB2', como: 'cortada', motivo: 'fica para outra entrega', origem: 'dono' }]]);
    assert.match(msgDe(stop(c, aqui(c, c.principal))), /: task aberta TB3\)/);
    anota(c, [['task.fora', { task: 'TB3', como: 'adiada', motivo: 'fica para outra entrega', origem: 'dono' }]]);
    assert.doesNotMatch(msgDe(stop(c, aqui(c, c.principal))), AVISO);
  });

  test(`${N}: o plano de B que existe e não abre conta como ilegível`, { skip: sobRoot }, () => {
    const c = cenaFechada();
    chmodSync(c.pastaB, 0o000);
    try {
      assert.match(msgDe(stop(c, aqui(c, c.principal))), /\/b em enabler\/GM-10-b: plano ilegível\)/);
      assert.match(relogioNovo(c, c.principal), /plano ilegível\)/);
    } finally { chmodSync(c.pastaB, 0o755); }
  });

  test(`${N}: outrosPlanosQueContam: raiz ilegível conta e raiz inválida não, com B lido; plano lido inválido, diário que não se lê e diário com arquivo que não é regular não dizem nada`, () => {
    const c = cenaFechada({ raiz: PLANO_R, b: FECHADO });
    const outros = () => outrosPlanosQueContam(c.principal, 'GM-10', c.b, c.pastaB, c.pastaPrincipal).map((o) => [o.estado, o.naRaiz, o.abertas]);
    assert.deepEqual(outros(), [['aberto', true, ['TR2']]], 'o controle');
    grava(c.b, '{quebrado');
    assert.deepEqual(outros(), [], 'o plano lido inválido: quem o leu já diz');
    grava(c.b, FECHADO);
    grava(c.principal, '{quebrado');
    assert.deepEqual(outros(), [], 'inválido na raiz vale como lista vazia');
    rmSync(join(c.pastaPrincipal, 'plano.json'));
    symlinkSync('plano.json', join(c.pastaPrincipal, 'plano.json'));
    assert.deepEqual(outros(), [['ilegivel', true, []]]);
    const [loop, fora] = [join(c.pastaPrincipal, 'events.loop.jsonl'), join(c.pastaPrincipal, 'copia.jsonl')];
    renameSync(loop, fora);
    symlinkSync('copia.jsonl', loop);
    assert.deepEqual(outros(), [], 'diário com um elo, mesmo com texto bom do outro lado: não se lê, não se afirma');
    rmSync(loop);
    writeFileSync(join(c.pastaPrincipal, 'events.loop.jsonl'), 'lixo\n');
    assert.deepEqual(outros(), [], 'diário corrompido');
  });

  test(`${N}: a sessão em B movido à mão (o registro aponta a pasta antiga) acha o plano aberto do próprio checkout`, () => {
    const c = cenaFechada();
    const novo = join(novoTmp('t13-mov-'), 'b-movida');
    renameSync(c.b, novo);
    assert.match(msgDe(stop(c, aqui(c, novo))), /b-movida em enabler\/GM-10-b: task aberta TB2\)/);
  });

  test(`${N}: diário corrompido não publica a entrega nem afirma nada do outro plano; o Stop diz a causa`, () => {
    const c = cena({ plano: 'nenhum', emVoo: false, eventos: PR_DA_SPEC_R2 });
    assert.equal(PUB(c), true, 'o controle');
    grava(c.principal, FECHADO);
    grava(c.b, PLANO_B);
    writeFileSync(join(c.pastaPrincipal, 'events.loop.jsonl'), 'lixo\n');
    assert.equal(PUB(c), false);
    assert.match(msgDe(stop(c)), /diário da entrega GM-10 ilegível/);
    assert.doesNotMatch(msgDe(stop(c)), AVISO);
    assert.deepEqual(outrosPlanosQueContam(c.principal, 'GM-10', c.b, c.pastaPrincipal, c.pastaPrincipal), []);
  });

  test(`${N}: com o aviso da data (os dois planos sem commit) os dois saem, e cada caminho sai inteiro 1 vez`, async () => {
    const c = cenaFechada({ principalNaEntrega: false });
    const texto = await avisoInteiro(c.b);
    assert.match(texto, /^há outro plano da entrega/, 'o que fazer e onde está vêm na frente');
    assert.match(texto, /; plano lido: o de …\/[^/; ]+; o plano\.json de …\/b difere e tem a mesma data de commit/, 'o aviso da data, com o nome curto do que já foi dito');
    assert.equal(vezes(texto, realpathSync(c.b)), 1, texto);
    assert.equal(vezes(texto, realpathSync(c.principal)), 1, texto);
    assert.ok(texto.startsWith(msgDe(stop(c))) && msgDe(stop(c)).length > 300, 'o Stop diz o mesmo texto, cortado');
  });

  test(`${N}: com o aviso de 2 checkouts da entrega só o que ainda não foi dito sai inteiro (C)`, async () => {
    const c = cenaFechada({ principalNaEntrega: false, outros: [{ branch: 'enabler/GM-10-c' }] });
    const m = await avisoInteiro(c.b);
    assert.match(m, AVISO);
    assert.match(m, /está em 2 checkouts \([^)]*…\/b em enabler\/GM-10-b/);
    for (const d of [c.principal, c.b, c.extras[0]]) assert.equal(vezes(m, realpathSync(d)), 1, `${d}: ${m}`);
  });

  test(`${N}: um checkout dentro do outro (a worktree sob a raiz) sai inteiro 1 vez, sem cortar o caminho pelo meio`, async () => {
    const c = cena({ plano: 'nenhum', emVoo: false });
    const dentro = join(realpathSync(c.principal), 'dentro', 'd');
    g(c.principal, 'worktree', 'add', '-q', '-b', 'enabler/GM-10-d', dentro);
    grava(c.principal, FECHADO);
    grava(dentro, PLANO_B);
    anota(c, T1_INTEGRADA);
    fecha(c);
    const m = await avisoInteiro(dentro, 'enabler/GM-10-d');
    assert.ok(m.includes(`(está em ${dentro} em enabler/GM-10-d: task aberta TB2)`), m);
    assert.match(m, /está em 2 checkouts \([^)]*…\/d em enabler\/GM-10-d/);
  });

  test(`${N}: com caminho de cerca de 350 letras o corte preserva o que fazer, onde está o plano e por que conta, no Stop e no relógio`, () => {
    const c = cenaFechada({ b: null });
    const base = realpathSync(novoTmp('t13-l-'));
    const falta = Math.max(20, 350 - base.length);
    const longe = join(base, 'p'.repeat(falta >> 1), 'q'.repeat(falta - (falta >> 1)), 'c');
    g(c.principal, 'worktree', 'add', '-q', '-b', 'enabler/GM-10-c', longe);
    grava(longe, PLANO_B);
    const inteiro = `${FAZER}${realpathSync(longe)} em enabler/GM-10-c: task aberta TB2)`;
    for (const texto of [msgDe(stop(c, aqui(c, c.principal))), relogioNovo(c, c.principal)]) assert.ok(texto.includes(inteiro), texto);
  });

  test(`${N}: cada coisa que o aviso manda fazer o resolve: trazer as tasks, consertar o plano, tirar a cópia e encerrar a entrega`, () => {
    const trazer = cenaFechada();
    cpSync(join(trazer.pastaB, 'plano.json'), join(trazer.pastaPrincipal, 'plano.json'));
    const s = stop(trazer);
    assert.match(s.json.reason, /despache TB2/);
    assert.doesNotMatch(msgDe(s), AVISO);
    const consertar = cenaFechada({ b: '{quebrado' });
    assert.match(msgDe(stop(consertar)), AVISO, 'o controle');
    grava(consertar.b, FECHADO);
    mudo(stop(consertar));
    const tirar = cenaFechada();
    g(tirar.principal, 'worktree', 'remove', '--force', tirar.b);
    mudo(stop(tirar, aqui(tirar, tirar.principal)));
    const encerrar = cenaFechada();
    anota(encerrar, ENCERRADA);
    mudo(stop(encerrar));
    assert.equal(relogioNovo(encerrar, encerrar.b), '', 'encerrada: o relógio também cala');
  });

  test(`${N}: 4 Stops seguidos só avisam: nenhum contador, nenhum loop.parar, nenhum evento novo`, () => {
    const c = cenaFechada();
    const antes = eventosEm(c.pastaPrincipal).length;
    for (let i = 0; i < 4; i++) assert.match(msgDe(stop(c)), AVISO);
    assert.equal(eventosEm(c.pastaPrincipal).length, antes);
    for (const d of [c.b, c.principal]) assert.equal(existsSync(join(d, '.harness', 'stop-contador.json')), false);
  });

  test(`${N}: nenhuma pergunta a mais ao git: as chamadas com o outro plano aberto são as mesmas com ele fechado`, () => {
    const lidas = [PLANO_B, { ...FECHADO, spec: 'docs/spec.md' }].map((b) => {
      const c = cenaFechada({ b, principalNaEntrega: false, datas: [NOVA, VELHA] });
      const reg = novoRegistro();
      stop(c, { extra: { PATH: `${gitFalso({ registro: reg })}:${FERR}:${c.amb.env.PATH}` } });
      return chamadas(reg);
    });
    assert.ok(lidas[0].length > 0);
    assert.deepEqual(lidas[0], lidas[1]);
  });

  test(`${N}: a entrega devolvida ao dono com tudo integrado cala o relógio, salvo com outro plano que ainda conta; e a ação que não é concluir segue como antes`, () => {
    for (const [b, fala] of [[PLANO_B, true], [FECHADO, false]]) {
      const c = cenaFechada({ b });
      anota(c, [['entrega.devolvida', { motivo: 'o dono faz' }]]);
      const texto = relogioNovo(c, c.principal);
      assert.equal(AVISO.test(texto), fala, texto);
      assert.equal(texto !== '', fala);
    }
  });

  test(`${N}: a sessão da worktree de task segue lendo só o próprio checkout, como a 2.9.0`, () => {
    const c = cenaFechada({ outros: [{ branch: 'wt/GM-10-T1' }] });
    grava(c.extras[0], FECHADO);
    cpSync(c.pastaPrincipal, join(c.extras[0], '.harness', 'entregas', 'GM-10'), { recursive: true });
    mudo(stop(c, aqui(c, c.extras[0])));
  });
});
