/**
 * GM-37 T13 (REQ-PAR-1): os leitores que partem da raiz da SESSÃO (Stop, relógio, cartão de início, custo do subagent e a guarda) leem o plano da entrega e o diário
 * certos quando a sessão está num checkout secundário (a #112): o diário é o da raiz principal, o plano o do checkout da entrega (`dirDoPlano`, T2).
 * Cada cena sobe um repositório git descartável com um checkout secundário B (branch `enabler/GM-10-b`) e roda o script real; nenhum `claude`.
 * Tabela script × estado (plano: só em B, só na raiz, nos dois; diário: na raiz principal, ausente, ilegível; git parado) com a cena de cada célula no fim do arquivo.
 * Mutações: test/mutacoes/gm37-t13.json.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, chmodSync, cpSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import * as diario from '../dist/diario.js';
import { entregaPublicada, raizDoDiario, dirDoPlanoPorArquivo } from '../dist/guarda.js';
import { AQUI, CONFIG_PADRAO, ambiente, g, novoTmp } from './_loop-cli-helpers.mjs';
import { rodarBruto } from './_adaptador-helpers.mjs';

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
const FERR = novoTmp('t13-ferr-');
writeFileSync(join(FERR, 'claude'), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });

/**
 * Repositório com o principal em `main` (config com onboarding) e o checkout secundário B na branch da entrega GM-10.
 * `plano`: onde o `plano.json` está: 'sec' (só em B, a #112), 'raiz' (só na raiz principal), 'ambos' (os dois, diferentes), 'nenhum'.
 * `emVoo`: T1 iniciada no diário da raiz principal por outra sessão (morta). `pastaNaRaiz`: a pasta da entrega existe na raiz principal.
 */
function cena({ plano = 'sec', emVoo = true, pastaNaRaiz = true, eventos = [] } = {}) {
  const amb = ambiente({ branch: 'main', plano: null, config: ONBOARDING });
  const b = join(novoTmp('t13-b-'), 'b');
  g(amb.dir, 'worktree', 'add', '-q', '-b', 'enabler/GM-10-b', b);
  const grava = (raiz, p) => {
    mkdirSync(join(raiz, '.harness', 'entregas', 'GM-10'), { recursive: true });
    writeFileSync(join(raiz, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify(p));
  };
  if (plano === 'sec' || plano === 'ambos') grava(b, PLANO_B);
  if (plano === 'raiz' || plano === 'ambos') grava(amb.dir, PLANO_R);
  const lista = [...(emVoo ? [['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA_S9 }]] : []), ...eventos];
  if (lista.length > 0) amb.semear(lista);
  if (!pastaNaRaiz) rmSync(amb.entregas, { recursive: true, force: true });
  return { amb, b, principal: amb.dir, pastaPrincipal: amb.entregas, pastaB: join(b, '.harness', 'entregas', 'GM-10'), sem: join(amb.dir, '.harness', 'entregas', '_sem-id') };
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
function gitFalso({ registro, trava = [], lento = 0, quebra = [] }) {
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const bin = novoTmp('t13-git-');
  const casos = [
    ...quebra.map((q) => `case " $* " in *" ${q} "*) echo boom >&2; exit 128;; esac`),
    ...trava.map((q) => `case " $* " in *" ${q} "*) exec sleep 30;; esac`),
  ].join('\n');
  writeFileSync(join(bin, 'git'), `#!/bin/sh\necho "$*" >> ${registro}\n${lento > 0 ? `sleep ${lento}\n` : ''}${casos}\nexec ${real} "$@"\n`, { mode: 0o755 });
  return bin;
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

  test('guarda-nao-da-b-por-publicada: plano nos dois ⇒ vale o da raiz (limite declarado, a escolha por data é do Stop e do relógio)', () => {
    const c = cena({ plano: 'ambos', emVoo: false, eventos: [...PR_DA_SPEC, ...INTEGRADA('T1'), ...INTEGRADA('TR2')] });
    assert.equal(entregaPublicada(c.b, 'GM-10', 'S1'), true, 'o plano da raiz (T1, TR2) está todo integrado; o de B ainda tem a TB2 aberta e não vale');
    const d = cena({ plano: 'ambos', emVoo: false, eventos: [...PR_DA_SPEC, ...INTEGRADA('T1')] });
    assert.equal(entregaPublicada(d.b, 'GM-10', 'S1'), false, 'e com a TR2 aberta na raiz a entrega não é publicada');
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

  test('prazo-do-git-volta-ao-padrao: depois de ler o checkout o prazo de 800 ms do Stop não fica no módulo (o git de 1 s do dirDoPlano seguinte responde)', async () => {
    const be = await import('../lib/base-entrega.mjs');
    const { ondeLerAEntrega } = await import('../scripts/stop-loop.mjs');
    const c = cena({ plano: 'ambos' });
    const antes = process.env.PATH;
    try {
      const lido = await ondeLerAEntrega(c.b, 'GM-10', 'enabler/GM-10-b', Date.now());
      assert.match(lido.aviso ?? '', /plano lido/, 'o dirDoPlano rodou');
      be.esquecerWorktrees();
      process.env.PATH = `${gitFalso({ registro: novoRegistro(), lento: 1 })}:${antes}`;
      const p = be.dirDoPlano(c.principal, 'GM-10');
      assert.notEqual(p.motivo, 'sem_git', 'o prazo voltou a 5 s: o git de 1 s respondeu');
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
  test('git-travado-no-plano-dos-dois: o git parado no worktree não derruba o Stop: decide pelo plano que o arquivo mostrou, com a causa no aviso, dentro do prazo do hook', () => {
    const c = cena({ plano: 'ambos' });
    const registro = novoRegistro();
    const bin = gitFalso({ registro, trava: ['worktree'] });
    const r = stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` }, timeout: 4500 });
    assert.equal(r.rc, 0, `o Stop não acabou no prazo: ${r.stderr}`);
    assert.equal(r.json?.decision, 'block');
    assert.match(r.json.reason, /despache TR2/, 'o plano da raiz, que o arquivo mostrou');
    assert.match(r.json.systemMessage, /git worktree list falhou/);
    assert.equal(chamadas(registro).filter((l) => /(^| )worktree( |$)/.test(l)).length, 1, 'a lista dos checkouts foi pedida 1 vez e a falha não se repete por item');
  });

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

  test('git-lento-e-sao: com cada git demorando 0,3 s o Stop com o plano nos dois não chama o git do dirDoPlano: segue block, com as mesmas chamadas do plano só na raiz', () => {
    const rodar = (plano, lento) => {
      const c = cena({ plano });
      const registro = novoRegistro();
      const bin = gitFalso({ registro, lento });
      const r = stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` }, timeout: 4800 });
      return { r, chamadas: chamadas(registro).map((l) => l.replace(/\/[^ ]*/g, '<caminho>')) };
    };
    const base = rodar('raiz', 0.3);
    const dois = rodar('ambos', 0.3);
    assert.equal(dois.r.rc, 0, 'acabou dentro do prazo do hook');
    assert.equal(dois.r.json?.decision, 'block', 'block, nunca aviso no lugar');
    assert.match(dois.r.json.reason, /despache TR2/);
    assert.match(dois.r.json.systemMessage, /o git está lento: li o plano da raiz principal/);
    assert.deepEqual(dois.chamadas, base.chamadas, 'as mesmas chamadas do Stop de antes: o worktree list não entrou');
  });

  test('git-lento-e-sao: com o git rápido a mesma cena usa o dirDoPlano (as chamadas do worktree list entram)', () => {
    const c = cena({ plano: 'ambos' });
    const registro = novoRegistro();
    const bin = gitFalso({ registro });
    const r = stop(c, { extra: { PATH: `${bin}:${FERR}:${c.amb.env.PATH}` } });
    assert.match(r.json.systemMessage, /plano lido: o de .*difere/);
    assert.equal(chamadas(registro).filter((l) => /(^| )worktree( |$)/.test(l)).length, 1);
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

  test('modulo-do-dirDoPlano-ausente: sem lib/base-entrega.mjs e com o plano nos dois o Stop diz a causa e não decide (nunca calado)', () => {
    const c = cena({ plano: 'ambos' });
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
