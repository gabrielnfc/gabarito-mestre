/**
 * Fumaça sem LLM da 2.8.3 (GM-34 T4, REQ-TET-1, REQ-TET-2, REQ-REL-1): quatro caminhos do que a 2.8.3 entrega, pelos SCRIPTS REAIS (`loop.mjs`, `stop-loop.mjs`, `relogio.mjs`, `sombra.mjs`), num repositório
 * descartável e sem nenhuma sessão do `claude`. O esperado vem do que a spec manda (REQ-*) e da saída do próprio CLI: o teste só executa o que o `proxima` e a recusa do `veredito` dizem.
 *
 *   fumaca-gm34-revisor-de-sha-antigo  PBI-47 T4: a retomada gasta antes do último `concluir` e o HEAD novo: o `proxima` manda retomar e a saída do `sha_diferente` leva ao APROVADO, sem `/liberar`
 *   fumaca-gm34-executor               PBI-108 T6: task do executor orquestrador com a dona viva dá `continuar`, mesmo com a retomada gasta (regressão da 2.8.0)
 *   fumaca-gm34-relogio-na-entrega     tudo integrado e nenhum `/loop` armado: a volta real do relógio abre turno por `concluir`; com a entrega encerrada, cala
 *   volta-2-8-2                        o `loop.mjs` da tag `gabarito-mestre--v2.8.2` lê o diário das 3 fumaças e o da recusa do teto (recusa-emenda-cli) sem `diario_invalido`
 * NÃO COBRE: o `claude` real (`ps` e `claude` do relógio são de mentira), o turno do relógio dentro do mod (`mod/test`), o `/clear` real. Sem a tag no clone (o job `gates` do ci.yml não a traz) a `volta-2-8-2` sai como `skip`.
 * Mutações: gates/test/mutacoes/gm34-t4.json. Entra em `npm test`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ambiente, comOrigin, escreve, novoTmp, planoDe, proporArgs } from './_loop-cli-helpers.mjs';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAIZ = join(GATES, '..', '..', '..');
const script = (n) => join(GATES, 'scripts', n);
const json = (txt) => { try { return JSON.parse(String(txt).trim().split('\n').at(-1)); } catch { return null; } };
const UMA_TASK = () => planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]);
/** Cada caminho roda 1 vez por arquivo, na ordem em que o 1º teste que o pede chega. */
const feitos = new Map();
const uma = (nome, faz) => { if (!feitos.has(nome)) feitos.set(nome, faz()); return feitos.get(nome); };

// ═══ o `loop.mjs` da 2.8.2, extraído da tag ═══════════════════════════════════════════════════════════════════════════════════════════

const TAG_2_8_2 = 'gabarito-mestre--v2.8.2';
let velha; // undefined: ainda não extraiu; null: a tag não existe neste clone
/** O `loop.mjs` da 2.8.2 numa pasta temporária (scripts, lib, dist e package.json da tag), ou `null` sem a tag. */
function loopDa282() {
  if (velha !== undefined) return velha;
  const base = 'plugins/gabarito-mestre/gates';
  const arquivo = spawnSync('git', ['archive', '--format=tar', TAG_2_8_2, ...['scripts', 'lib', 'dist', 'package.json'].map((x) => `${base}/${x}`)], { cwd: RAIZ, maxBuffer: 256 * 1024 * 1024 });
  if (arquivo.status !== 0) return (velha = null);
  const pasta = novoTmp('gm34-v282-');
  const tar = spawnSync('tar', ['-x', '-C', pasta], { input: arquivo.stdout });
  return (velha = tar.status === 0 ? join(pasta, base, 'scripts', 'loop.mjs') : null);
}
/** O `proxima` da 2.8.2 sobre o diário de `amb`, que ele só lê; `null` sem a tag. */
function proximaDa282(amb, extra = {}) {
  const loop = loopDa282();
  if (loop === null) return null;
  const r = spawnSync(process.execPath, [loop, 'proxima', '--vivos', '0'], { cwd: amb.dir, encoding: 'utf8', env: { ...amb.env, ...extra } });
  return { rc: r.status, j: json(r.stdout), saida: `${r.stdout}${r.stderr}` };
}

const ok = (amb, args, extra = {}) => { const r = amb.cli(args, { extra }); assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`); return r.j; };

// ═══ 1. revisor de sha antigo ═════════════════════════════════════════════════════════════════════════════════════════════════════════

function revisorDeShaAntigo() {
  const amb = ambiente({ plano: UMA_TASK() });
  const cli = (a) => ok(amb, a);
  const proxima = () => cli(['proxima', '--vivos', '0']).acao;
  const o = { reabertas: [] };
  cli(['abrir', 'T1']); cli(['iniciar', 'T1', 'implementador']);
  // 1º voo: o implementador morre e a retomada se gasta
  o.morte1 = proxima();
  cli(['reabrir', o.morte1.task]);
  // 2º voo: implementa e conclui (o `concluir` sem `--motivo` é progresso)
  cli(['iniciar', 'T1', 'implementador']);
  amb.commitNaWt('T1', 'src/t1.txt');
  cli(['concluir', 'T1']);
  const despacho = proxima();
  o.despacho = { tipo: despacho.tipo, itens: despacho.itens.map((i) => [i.task, i.papel]) };
  cli(['iniciar', despacho.itens[0].task, despacho.itens[0].papel]);
  o.visto = amb.topo('wt/GM-10-T1');
  // o HEAD anda depois do `iniciar` do revisor (o commit que ele não viu), e o revisor morre
  amb.commitNaWt('T1', 'src/t1.txt', 'depois do iniciar do revisor\n');
  o.novo = amb.topo('wt/GM-10-T1');
  o.morte2 = proxima();
  o.morte2_282 = proximaDa282(amb);
  cli(['reabrir', o.morte2.task]);
  // o `proxima` despacha o revisor de novo; ele termina com APROVADO no sha que recebeu
  const segundo = proxima();
  o.despacho2 = { tipo: segundo.tipo, itens: segundo.itens.map((i) => [i.task, i.papel]) };
  cli(['iniciar', segundo.itens[0].task, segundo.itens[0].papel]);
  const recusa = amb.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0']);
  o.recusa = { rc: recusa.rc, erro: recusa.j?.erro, mensagem: recusa.j?.mensagem ?? '' };
  o.comandos = [...o.recusa.mensagem.matchAll(/`loop\.mjs ([^`]+)`/g)].map((m) => m[1]);
  o.eventosAntes = amb.eventos().length;
  // a saída da recusa, à risca e nesta ordem
  for (const c of o.comandos) cli(c.split(' '));
  const veredito = amb.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0']);
  o.veredito = { rc: veredito.rc };
  o.final = proxima();
  o.eventos = amb.eventos();
  o.inicioDoRevisor = o.eventos.filter((e) => e.tipo === 'task.iniciada' && e.dados.papel === 'revisor').at(-1).dados.sha;
  o.aprovadoNoSha = o.eventos.filter((e) => e.tipo === 'review.veredito').at(-1).dados.sha;
  o.velha = proximaDa282(amb);
  return o;
}

test('fumaca-gm34-revisor-de-sha-antigo: retomada gasta antes do último `concluir` e HEAD novo: o `proxima` manda retomar (a 2.8.2 parava), a recusa do `sha_diferente` diz os 3 comandos em ordem e executá-los leva ao APROVADO no sha novo, sem `/liberar`', () => {
  const o = uma('revisor', revisorDeShaAntigo);
  assert.deepEqual([o.morte1.tipo, o.morte1.task], ['retomar', 'T1'], 'a 1ª morte do implementador é retomada');
  assert.deepEqual(o.despacho, { tipo: 'despachar', itens: [['T1', 'revisor']] });
  assert.notEqual(o.visto, o.novo, 'o HEAD andou depois do `iniciar` do revisor');
  assert.deepEqual([o.morte2.tipo, o.morte2.task], ['retomar', 'T1'], 'a retomada gasta antes do último `concluir` voltou: a morte do revisor é retomada, não `nao_conseguiu`');
  assert.deepEqual(o.despacho2, { tipo: 'despachar', itens: [['T1', 'revisor']] });
  assert.deepEqual([o.recusa.rc, o.recusa.erro], [1, 'sha_diferente']);
  assert.match(o.recusa.mensagem, /nada foi gravado/);
  assert.deepEqual(o.comandos, ['reabrir T1', 'concluir T1 --motivo gate', 'iniciar T1 revisor'], o.recusa.mensagem);
  assert.equal(o.inicioDoRevisor, o.novo, 'o revisor da saída recebe o commit novo');
  assert.equal(o.veredito.rc, 0);
  assert.equal(o.aprovadoNoSha, o.novo, 'o APROVADO vale para o commit que o revisor viu');
  assert.deepEqual([o.final.tipo, o.final.tasks], ['integrar', ['T1']], 'a task aprovada segue para o `integrar`');
  const origens = o.eventos.filter((e) => e.tipo === 'task.reaberta').map((e) => e.dados.origem);
  assert.deepEqual(origens, ['retomada', 'retomada', 'retomada'], 'só retomadas: nenhum `/liberar` do dono nem da Sombra');
  assert.equal(o.eventos.some((e) => e.tipo === 'loop.parar'), false, 'o loop não parou');
});

// ═══ 2. executor orquestrador ═════════════════════════════════════════════════════════════════════════════════════════════════════════

const stopDe = (amb, sessao = 'S1') => {
  const r = spawnSync(process.execPath, [script('stop-loop.mjs')], { cwd: amb.dir, encoding: 'utf8', env: amb.env, input: JSON.stringify({ session_id: sessao, cwd: amb.dir, background_tasks: [] }) });
  const j = json(r.stdout);
  return { decision: j?.decision, texto: `${j?.reason ?? ''}${j?.systemMessage ?? ''}` };
};

function executor() {
  const amb = ambiente({ plano: UMA_TASK() });
  const cli = (a) => ok(amb, a);
  const proxima = () => cli(['proxima', '--vivos', '0']).acao;
  const o = {};
  cli(['abrir', 'T1']); cli(['iniciar', 'T1', 'implementador']);
  o.morte = proxima();
  cli(['reabrir', 'T1']); // a retomada se gasta
  cli(['iniciar', 'T1', 'implementador', '--executor', 'orquestrador', '--motivo', 'a regra barrou o agente']);
  o.acao = proxima();
  o.stop = stopDe(amb);
  o.velha = proximaDa282(amb);
  amb.commitNaWt('T1', 'src/t1.txt');
  o.concluir = amb.cli(['concluir', 'T1']).rc;
  o.depois = proxima();
  o.retomadas = amb.eventos().filter((e) => e.tipo === 'task.reaberta' && e.dados.origem === 'retomada').length;
  return o;
}

test('fumaca-gm34-executor: task do executor orquestrador com a dona viva dá `continuar`, mesmo com a retomada gasta (regressão da 2.8.0); o Stop manda seguir nela e o `concluir` do `continuar` é aceito', () => {
  const o = uma('executor', executor);
  assert.deepEqual([o.morte.tipo, o.morte.task], ['retomar', 'T1']);
  assert.equal(o.retomadas, 1, 'a retomada está gasta');
  assert.deepEqual(o.acao, { tipo: 'continuar', task: 'T1', ponteiro: '.harness/worktrees/T1' });
  assert.equal(o.stop.decision, 'block', 'o Stop cobra a task em voo do executor');
  assert.match(o.stop.texto, /T1/);
  assert.equal(o.concluir, 0, 'o `concluir` do `continuar` é aceito pela mesma dona');
  assert.deepEqual([o.depois.tipo, o.depois.itens.map((i) => [i.task, i.papel])], ['despachar', [['T1', 'revisor']]]);
});

// ═══ 3. relógio na entrega ════════════════════════════════════════════════════════════════════════════════════════════════════════════

const SESSAO_R = 'sR';
const PID_R = 900001;
/** `ps` e `claude` de mentira, num PATH só deles: o processo que chama o `ps` aparece como filho do `claude` da sessão R. */
function ferramentas() {
  const dir = novoTmp('gm34-ferr-');
  writeFileSync(join(dir, 'eu'), String(PID_R));
  writeFileSync(join(dir, 'tabela'), `${PID_R} 1 Fri Dec 25 10:00:01 2026 claude\n`);
  writeFileSync(join(dir, 'agentes.json'), '[]');
  writeFileSync(join(dir, 'ps'), `#!/bin/sh\necho "$PPID $(cat '${join(dir, 'eu')}') Fri Dec 25 09:00:00 2026 node"\ncat '${join(dir, 'tabela')}'\n`);
  writeFileSync(join(dir, 'claude'), `#!/bin/sh\ncat '${join(dir, 'agentes.json')}'\n`);
  for (const f of ['ps', 'claude']) chmodSync(join(dir, f), 0o755);
  return dir;
}
const sinaisDoLoop = (amb) => {
  const pasta = join(amb.dir, '.harness', 'contexto');
  return existsSync(pasta) ? readdirSync(pasta).filter((n) => /^loop-dinamico\./.test(n)) : [];
};

function relogioNaEntrega() {
  const dir = ferramentas();
  const amb = ambiente({ config: { gates: { suites: ["echo '# pass 1'"] }, loop: { slots: 2 }, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } }, plano: UMA_TASK() });
  const extra = { PATH: `${dir}:${amb.env.PATH}`, CLAUDE_CODE_SESSION_ID: SESSAO_R, GABARITO_ESTADO_DIR: join(dir, 'estado') };
  const cli = (a) => ok(amb, a, extra);
  const o = {};
  cli(['abrir', 'T1']); cli(['iniciar', 'T1', 'implementador']);
  amb.commitNaWt('T1', 'src/t1.txt');
  for (const a of [['concluir', 'T1'], ['iniciar', 'T1', 'revisor'], ['veredito', 'T1', 'APROVADO', '1', '0', '0'], ['integrar', 'T1']]) cli(a);
  amb.fechar();
  o.dono = amb.eventos().find((e) => e.tipo === 'task.iniciada').dados.dono;
  o.proxima = cli(['proxima', '--vivos', '0']).acao;
  o.sinaisAntes = sinaisDoLoop(amb);
  const volta = () => {
    const r = spawnSync(process.execPath, [script('relogio.mjs'), 'volta'], { cwd: amb.dir, encoding: 'utf8', env: { ...amb.env, ...extra }, input: JSON.stringify({ agentes: [], propria: SESSAO_R, ocupada: false }) });
    return { rc: r.status, j: json(r.stdout), saida: `${r.stdout}${r.stderr}` };
  };
  o.volta = volta();
  o.fichas = readdirSync(join(amb.dir, '.harness', 'contexto', 'relogio')).filter((n) => /\.acao\./.test(n));
  o.repetida = volta(); // a mesma ação, no mesmo estado, não abre outro turno logo depois
  o.sinaisDepois = sinaisDoLoop(amb);
  o.velha = proximaDa282(amb, extra);
  // a entrega é encerrada: o relógio cala, e não cria ficha
  escreve(amb, 'loop', 'entrega.encerrada', { entrega: 'GM-10', pr: 5, via: 'head', mergeado_em: new Date(Date.now() + 1000).toISOString() }, new Date(Date.now() + 2000).toISOString());
  o.encerrada = volta();
  o.fichasDepois = readdirSync(join(amb.dir, '.harness', 'contexto', 'relogio')).filter((n) => /\.acao\./.test(n));
  return o;
}

test('fumaca-gm34-relogio-na-entrega: tudo integrado e nenhum `/loop` armado: a volta real do relógio abre turno por `concluir` (1 ficha, sem repetir na volta seguinte); com a entrega encerrada, cala', () => {
  const o = uma('relogio', relogioNaEntrega);
  assert.equal(o.dono.sessao, SESSAO_R);
  assert.equal(o.dono.pid, PID_R, 'a dona gravada pelo CLI é o `claude` da sessão R');
  assert.equal(o.proxima.tipo, 'concluir', 'tudo integrado: a ação do núcleo é concluir');
  assert.deepEqual(o.sinaisAntes, [], 'nenhum `/loop` armado: não há sinal do loop dinâmico');
  assert.equal(o.volta.rc, 0, o.volta.saida);
  assert.deepEqual({ ok: o.volta.j.ok, ativo: o.volta.j.ativo, fala: o.volta.j.fala, abrir: o.volta.j.abrir, avisar: o.volta.j.avisar }, { ok: true, ativo: true, fala: true, abrir: true, avisar: false });
  assert.match(o.volta.j.linhas[0], /há ação pronta: concluir\./);
  assert.equal(o.fichas.length, 1, 'a volta que abre cria 1 ficha');
  assert.deepEqual([o.repetida.j.fala, o.repetida.j.abrir], [true, false], 'o mesmo estado não abre outro turno na volta seguinte');
  assert.deepEqual(o.sinaisDepois, [], 'o relógio não arma o `/loop`: quem grava o sinal é o mod');
  assert.deepEqual({ ok: o.encerrada.j.ok, fala: o.encerrada.j.fala, abrir: o.encerrada.j.abrir, linhas: o.encerrada.j.linhas }, { ok: true, fala: false, abrir: false, linhas: [] }, 'entrega encerrada: o relógio cala');
  assert.equal(o.fichasDepois.length, 1, 'a volta que cala não cria ficha');
});

// ═══ 4. a volta à 2.8.2 ═══════════════════════════════════════════════════════════════════════════════════════════════════════════

const REQ_DA = { T1: 'REQ-A-1' };
const CFG = { sombra: { libera_teto: true, julga_emendas: true } };
const BOA = { resposta: 'não libera', texto: 'a spec não sustenta outro ciclo', pergunta_enviesada: false, fontes: ['docs/spec.md:3'], libera: false };

/** O diário do teste `recusa-emenda-cli-segue-o-proxima`: task no teto, recusa da Sombra, emenda aprovada, pergunta nova e `liberar --origem sombra`. */
function recusaDoTeto() {
  const plano = { entrega: 'GM-10', spec: 'docs/spec.md', tasks: ['T1'].map((id) => ({ id, deps: [], arquivos: [`src/${id.toLowerCase()}.txt`], reqs: [REQ_DA[id]] })) };
  const amb = ambiente({ plano });
  mkdirSync(join(amb.dir, 'docs'), { recursive: true });
  writeFileSync(join(amb.dir, 'docs', 'spec.md'), '# Spec\n\n' + ['A', 'B', 'C', 'D', 'E'].map((x) => `**REQ-${x}-1** regra ${x}.\n`).join('\n'));
  comOrigin(amb, CFG);
  const cli = (a) => ok(amb, a);
  cli(['abrir', 'T1']); cli(['iniciar', 'T1', 'implementador']);
  amb.commitNaWt('T1', 'src/t1.txt', 'a\n'); cli(['concluir', 'T1']); cli(['iniciar', 'T1', 'revisor']);
  const achado = (n) => { mkdirSync(join(amb.wt('T1'), '.tmp-gabarito'), { recursive: true }); writeFileSync(join(amb.wt('T1'), '.tmp-gabarito', `review-r${n}.md`), `achado r${n}\n`); };
  achado(1); cli(['veredito', 'T1', 'REPROVADO', '1', '1', '0']); cli(['iniciar', 'T1', 'correcao']);
  amb.commitNaWt('T1', 'src/t1.txt', 'b\n'); cli(['concluir', 'T1']); cli(['iniciar', 'T1', 'revisor']);
  achado(2); cli(['veredito', 'T1', 'REPROVADO', '2', '1', '0']);
  amb.fechar();
  const sombra = (args) => {
    const r = spawnSync(process.execPath, [script('sombra.mjs'), ...args], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
    assert.equal(r.status, 0, `sombra ${args.join(' ')}: ${r.stdout}${r.stderr}`);
    return json(r.stdout);
  };
  const decidir = (extra) => {
    const hash = sombra(['perguntar', '--task', 'T1', '--libera-teto']).hash;
    const f = join(amb.tmpSistema, `r-${hash}.json`);
    writeFileSync(f, JSON.stringify({ ...BOA, ...extra }));
    sombra(['registrar', hash, f]);
    return hash;
  };
  const o = {};
  decidir({});
  o.recusa = cli(['proxima', '--vivos', '0']).acao.liberacao;
  const seq = cli(proporArgs(amb, { req: 'REQ-A-1', task: 'T1' })).proposta_seq;
  o.velhaComProposta = proximaDa282(amb);
  cli(['emenda', 'julgar', String(seq), 'aprovar']);
  const h2 = decidir({ libera: true, texto: 'com a emenda a spec sustenta outro ciclo' });
  cli(['liberar', 'T1', '--origem', 'sombra', '--hash', h2]);
  o.amb = amb;
  o.velha = proximaDa282(amb);
  o.atual = cli(['proxima', '--vivos', '0']).acao;
  return o;
}

test('volta-2-8-2: o `loop.mjs` da tag da 2.8.2 lê o diário das fumaças e o da recusa do teto (emenda, Sombra e `liberar`) sem `diario_invalido`; e a 2.8.2 para onde a 2.8.3 retoma', (t) => {
  const r = uma('revisor', revisorDeShaAntigo);
  const e = uma('executor', executor);
  const l = uma('relogio', relogioNaEntrega);
  const c = uma('recusa', recusaDoTeto);
  const antigas = [['revisor', r.velha], ['revisor (morte do revisor)', r.morte2_282], ['executor', e.velha], ['relógio', l.velha], ['recusa do teto', c.velha], ['recusa do teto (proposta aberta)', c.velhaComProposta]];
  if (antigas.some(([, x]) => x === null)) return t.skip(`a tag ${TAG_2_8_2} não existe neste clone`);
  for (const [nome, x] of antigas) {
    assert.equal(x.rc, 0, `${nome}: a 2.8.2 recusou o diário: ${x.saida.slice(0, 300)}`);
    assert.doesNotMatch(x.saida, /diario_invalido/, `${nome}: diario_invalido na 2.8.2`);
    assert.ok(x.j?.acao !== undefined, `${nome}: a 2.8.2 respondeu sem ação: ${x.saida.slice(0, 200)}`);
  }
  // o que a seção "Volta" do CHANGELOG diz: no ponto em que a 2.8.3 manda retomar, a 2.8.2 para (a retomada gasta antes do último `concluir`)
  assert.deepEqual([r.morte2.tipo, r.morte2_282.j.acao.tipo, r.morte2_282.j.acao.motivo], ['retomar', 'parar', 'nao_conseguiu']);
  // a task do executor segue em `continuar` nas duas
  assert.deepEqual([e.acao.tipo, e.velha.j.acao.tipo], ['continuar', 'continuar']);
  // o relógio não deixa nada que a 2.8.2 leia: a ação da 2.8.2 é a mesma do núcleo de hoje
  assert.equal(l.velha.j.acao.tipo, 'concluir');
  // a recusa do teto, com a emenda aprovada e a Sombra liberando: a task volta a `pendente` nas duas, sem `/liberar` do dono
  assert.equal(c.velha.j.acao.tipo, c.atual.tipo);
  assert.equal(c.recusa.oferecer, false);
  assert.equal(typeof c.recusa.saida, 'string', 'a recusa diz a saída (2.8.3)');
  assert.equal(c.velhaComProposta.j.acao.liberacao?.saida, undefined, 'a 2.8.2 não traz a saída da recusa: volta sem ela');
  // nenhum evento novo: todo tipo de evento que as fumaças gravaram é conhecido da 2.8.2
  const tipos = new Set([...r.eventos, ...c.amb.eventos()].map((x) => x.tipo));
  const formas = spawnSync('git', ['show', `${TAG_2_8_2}:plugins/gabarito-mestre/gates/src/formas.ts`], { cwd: RAIZ, encoding: 'utf8' }).stdout;
  for (const tipo of tipos) assert.ok(formas.includes(`'${tipo}'`), `o evento ${tipo} não existe na 2.8.2`);
});
