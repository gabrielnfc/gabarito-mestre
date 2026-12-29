/**
 * GM-37 T13 (REQ-PAR-1): os leitores que partem da raiz da SESSÃO (Stop, relógio, cartão de início, custo do subagent e a guarda) leem o plano da entrega e o diário
 * certos quando a sessão está num checkout secundário (a #112): o diário é o da raiz principal, o plano o do checkout da entrega (`dirDoPlano`, T2).
 * Cada cena sobe um repositório git descartável com um checkout secundário B (branch `enabler/GM-10-b`) e roda o script real; nenhum `claude`.
 * Tabela script × estado (plano: só em B, só na raiz, nos dois; diário: na raiz principal, ausente, ilegível; git parado) com a cena de cada célula no fim do arquivo.
 * Mutações: test/mutacoes/gm37-t13.json.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, chmodSync, cpSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import * as diario from '../dist/diario.js';
import { entregaPublicada } from '../dist/guarda.js';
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
function cartao(c, { origem = 'clear', cwd = c.b, projeto = c.b, extra = {}, script = CARTAO } = {}) {
  const r = spawnSync(process.execPath, [script, '--hook'], { cwd, input: JSON.stringify({ session_id: 'S1', source: origem, hook_event_name: 'SessionStart' }), encoding: 'utf8', env: ambienteDe(c, extra, projeto) });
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
function gitFalso({ registro, trava = [] }) {
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const bin = novoTmp('t13-git-');
  const casos = trava.map((q) => `case " $* " in *" ${q} "*) exec sleep 30;; esac`).join('\n');
  writeFileSync(join(bin, 'git'), `#!/bin/sh\necho "$*" >> ${registro}\n${casos}\nexec ${real} "$@"\n`, { mode: 0o755 });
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

  test('cartao-sem-a-entrega-na-raiz: a raiz principal sem a pasta da entrega ⇒ o sessao.inicio fica na árvore da sessão, como hoje', () => {
    const c = cena({ plano: 'sec', emVoo: false, pastaNaRaiz: false });
    const r = cartao(c, { origem: 'clear' });
    assert.equal(r.rc, 0, r.stderr);
    assert.equal(tiposEm(c.pastaB, 'sessao.inicio').length, 1, 'em B');
    assert.equal(existsSync(c.pastaPrincipal), false, 'a raiz principal não ganhou a pasta da entrega');
  });
});

// ───────────────────────────────────────────────────────────────────────────── custo do subagent

describe('custo do subagent', () => {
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

  test('projeto-dir-ausente-sai-0: sem CLAUDE_PROJECT_DIR o cwd do hook (B) acha a mesma pasta e sai 0', () => {
    const { c, rodar } = cenaDeCusto();
    const r = rodar({}, USO, null);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(tiposEm(c.pastaPrincipal, 'custo.medicao').length, 1);
  });
});

// ───────────────────────────────────────────────────────────────────────────── a entrega no principal: igual a hoje

describe('entrega-no-principal-igual', () => {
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
