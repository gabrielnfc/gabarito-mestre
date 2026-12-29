/**
 * Fumaça sem modelo da 2.9.0 (GM-28 T12; REQ-FLX-1, REQ-FLX-2, REQ-REG-7, REQ-MET-1, REQ-DNO-4, REQ-MIU-1): quatro caminhos do que a 2.9.0 muda, pelos SCRIPTS REAIS (`loop.mjs`, os hooks do dono
 * `comando-dono.mjs` e `liberar-teto.mjs`), cada um num repositório descartável (pasta temporária fora do checkout) e nenhuma sessão do `claude`. O `gh` é falso (o de `fixtures/gh-encerramento`).
 * O esperado vem do que a spec manda (REQ-*) e da saída do próprio CLI: o teste só executa o que o `proxima` e as recusas dizem.
 *
 *   fumaca-gm28-fluxo                   numa entrega só: `concluir` com `gates.rapidos` vermelho (recusa, nada gravado) e depois verde; `veredito --categorias`; `veredito-entrega`; `metricas`, nessa ordem,
 *                                       e o `metricas` lê a categoria, as rodadas e o tempo de aprovada a integrada; o `veredito-entrega` se prova pelo diário (evento e ordem)
 *   fumaca-gm28-encerrada-e-reaberta    o `/encerrar` do dono (hook real) ⇒ o `proxima` espera com `entrega_encerrada` e diz a via e o comando; o `/reabrir-entrega` ⇒ volta a despachar
 *   fumaca-gm28-git-parado              o git que não roda (licença pendente): a recusa do `/liberar` do dono diz a causa e o comando, e a pasta que não é repositório segue `fora_de_repo`
 *   volta-2-8-5                         o `loop.mjs` da tag `gabarito-mestre--v2.8.5` lê os diários das cenas, com os 2 tipos novos, sem `diario_invalido` e pedindo atualizar o plugin; e o que a seção
 *                                       "Volta" do CHANGELOG [2.9.0] diz que a 2.8.5 faz, ela faz
 *   nenhum-comando-vazio                nenhum comando do ESPEC do CLI responde `nao_implementado` (os 9 que nasceram ligados ao despacho já têm módulo)
 * NÃO COBRE: o `claude` real, o mod (o aviso do pouso sem loop está em `mod/test`), o `gh` real, o Linux. Sem a tag no clone (o job `gates` do ci.yml não a traz) a `volta-2-8-5` sai como `skip`.
 * Mutações: gates/test/mutacoes/gm28-t12.json. Entra em `npm test`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIPOS_EVENTO } from '../dist/formas.js';
import { ESPEC_DO_CLI } from '../scripts/loop.mjs';
import { ambiente, CONFIG_PADRAO, comOrigin, g, IMPL_E, APROVA_E, INTEGRA_E, novoTmp, paraAntiga, planoDe } from './_loop-cli-helpers.mjs';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAIZ = join(GATES, '..', '..', '..');
const script = (n) => join(GATES, 'scripts', n);
const GH_FIXTURE = join(GATES, 'test', 'fixtures', 'gh-encerramento');
const json = (txt) => { try { return JSON.parse(String(txt).trim().split('\n').at(-1)); } catch { return null; } };
/** Cada cena roda 1 vez por arquivo, na ordem em que o 1º teste que a pede chega. */
const feitos = new Map();
const uma = (nome, faz) => { if (!feitos.has(nome)) feitos.set(nome, faz()); return feitos.get(nome); };
const ok = (amb, args) => { const r = amb.cli(args); assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`); return r; };
/** Bytes de todo o diário da entrega: recusa = nada gravado, byte a byte. */
const foto = (amb) => readdirSync(amb.entregas).filter((f) => f.endsWith('.jsonl')).sort().map((f) => `${f}\n${readFileSync(join(amb.entregas, f), 'utf8')}`).join('\n');
const UMA_TASK = () => planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]);

/** O hook do comando que o dono digita (`UserPromptExpansion`), do script `script`, no `cwd`, com o ambiente `env`. */
function hookDoDono(arquivo, comando, args, cwd, env) {
  const r = spawnSync(process.execPath, [arquivo], { cwd, env, encoding: 'utf8', timeout: 60_000, input: JSON.stringify({ session_id: 'S-dono', cwd, hook_event_name: 'UserPromptExpansion', command_name: `gabarito-mestre:${comando}`, command_args: args, command_source: 'plugin' }) });
  const j = json(r.stdout);
  return { rc: r.status, j, texto: String(j?.reason ?? j?.systemMessage ?? ''), out: `${r.stdout}${r.stderr}` };
}

// ═══ o plugin da 2.8.5, extraído da tag ═══════════════════════════════════════════════════════════════════════════════════════════════

const TAG_2_8_5 = 'gabarito-mestre--v2.8.5';
let velha; // undefined: ainda não extraiu; null: a tag não existe neste clone
/** Scripts, lib, dist e package.json da 2.8.5 numa pasta temporária: `{gates, script(n)}`, ou `null` sem a tag. */
function pluginDa285() {
  if (velha !== undefined) return velha;
  const base = 'plugins/gabarito-mestre';
  const arquivo = spawnSync('git', ['archive', '--format=tar', TAG_2_8_5, ...['scripts', 'lib', 'dist', 'package.json'].map((x) => `${base}/gates/${x}`)], { cwd: RAIZ, maxBuffer: 256 * 1024 * 1024 });
  if (arquivo.status !== 0) return (velha = null);
  const pasta = novoTmp('gm28-v285-');
  const tar = spawnSync('tar', ['-x', '-C', pasta], { input: arquivo.stdout });
  const gates = join(pasta, base, 'gates');
  return (velha = tar.status === 0 ? { gates, script: (n) => join(gates, 'scripts', n) } : null);
}
/** Um comando do `loop.mjs` da 2.8.5 sobre o repositório do `amb`. */
function loopDa285(v, amb, args) {
  const r = spawnSync(process.execPath, [v.script('loop.mjs'), ...args], { cwd: amb.dir, encoding: 'utf8', env: amb.env, timeout: 60_000 });
  return { rc: r.status, j: json(r.stdout), saida: `${r.stdout}${r.stderr}` };
}

// ═══ 1. o fluxo: concluir com a checagem rápida, veredito com categoria, review da entrega e métricas ═══════════════════════════════════

const LINT = { nome: 'lint', cmd: 'if grep -q ERRO src/t1.txt; then echo "src/t1.txt:1:1 erro de lint"; exit 1; fi' };
const comRapidos = { ...CONFIG_PADRAO, gates: { ...CONFIG_PADRAO.gates, rapidos: [LINT] } };

const fluxo = () => {
  const amb = ambiente({ config: comRapidos, plano: UMA_TASK() });
  const o = { amb };
  ok(amb, ['abrir', 'T1']); ok(amb, ['iniciar', 'T1', 'implementador']);
  // o `concluir` com o lint vermelho: recusa e nada é gravado; depois do conserto, o mesmo comando grava
  amb.commitNaWt('T1', 'src/t1.txt', 'ERRO\n');
  const antes = foto(amb);
  o.vermelho = amb.cli(['concluir', 'T1']);
  o.vermelhoNaoGravou = foto(amb) === antes;
  amb.commitNaWt('T1', 'src/t1.txt', 'limpo\n', 'fix(GM-10): lint');
  o.verde = amb.cli(['concluir', 'T1']);
  // o 1º review reprova com a categoria; a correção volta e o 2º aprova
  ok(amb, ['iniciar', 'T1', 'revisor']);
  mkdirSync(join(amb.wt('T1'), '.tmp-gabarito'), { recursive: true });
  writeFileSync(join(amb.wt('T1'), '.tmp-gabarito', 'review-r1.md'), '1. MAJOR src/t1.txt:1 achado\n');
  o.reprovado = ok(amb, ['veredito', 'T1', 'REPROVADO', '1', '0', '1', '--categorias', 'contrato']);
  ok(amb, ['iniciar', 'T1', 'correcao']);
  amb.commitNaWt('T1', 'src/t1.txt', 'limpo e corrigido\n', 'fix(GM-10): achado');
  ok(amb, ['concluir', 'T1']); ok(amb, ['iniciar', 'T1', 'revisor']);
  ok(amb, ['veredito', 'T1', 'APROVADO', '2', '0', '0']);
  ok(amb, ['integrar', 'T1']);
  // o review da entrega, do HEAD de agora
  writeFileSync(join(amb.dir, 'review-da-entrega.md'), '# Review da entrega\n\nAPROVADO: nenhum BLOCKER nem MAJOR.\n');
  o.head = amb.topo();
  o.entrega = ok(amb, ['veredito-entrega', 'APROVADO', '--sha', o.head, '--rodada', '1', '--blocker', '0', '--major', '0', '--relatorio', 'review-da-entrega.md']);
  // as métricas leem o que os outros 3 gravaram, e não gravam nada
  const bytes = foto(amb);
  o.metricas = ok(amb, ['metricas', '--entrega', 'GM-10', '--json']);
  o.metricasNaoGravou = foto(amb) === bytes;
  o.tipos = amb.tipos();
  return o;
};

test('fumaca-gm28-fluxo: numa entrega só, `concluir` (com `gates.rapidos`), `veredito` (com `--categorias`), `veredito-entrega` e `metricas`, nessa ordem; o `metricas` lê a categoria, as rodadas e o tempo de aprovada a integrada, e o diário traz o `veredito-entrega` na ordem', () => {
  const o = uma('fluxo', fluxo);
  // 1. o `concluir`: vermelho recusa sem gravar; verde grava (a task.concluida leva o sha da branch da task)
  assert.equal(o.vermelho.rc, 1, o.vermelho.out);
  assert.equal(o.vermelho.j.erro, 'rapido_vermelho');
  assert.match(o.vermelho.j.mensagem, /src\/t1\.txt:1:1 erro de lint/);
  assert.equal(o.vermelhoNaoGravou, true, 'a recusa não grava nada');
  assert.equal(o.verde.rc, 0, o.verde.out + o.verde.err);
  assert.equal(o.verde.j.evento.tipo, 'task.concluida');
  // 2. o `veredito` com a categoria: o veredito de sempre e o evento novo, logo depois
  assert.equal(o.reprovado.j.categorias?.tipo, 'review.categorias');
  assert.deepEqual(o.reprovado.j.categorias.categorias, ['contrato']);
  // 3. o `veredito-entrega` grava o do HEAD
  assert.deepEqual([o.entrega.j.veredito, o.entrega.j.sha, o.entrega.j.relatorio, o.entrega.j.rodada, o.entrega.j.blocker, o.entrega.j.major], ['APROVADO', o.head, 'review-da-entrega.md', 1, 0, 0]);
  // a ordem do diário: a recusa nunca entra; a categoria vem depois do veredito; o review da entrega é o último
  assert.deepEqual(o.tipos, ['task.iniciada', 'task.concluida', 'task.iniciada', 'review.veredito', 'review.categorias', 'task.iniciada', 'task.concluida', 'task.iniciada', 'review.veredito', 'task.integrada', 'veredito.entrega']);
  // 4. o `metricas` lê o que os outros gravaram: a categoria, as 2 rodadas até aprovar, a 1ª reprovada e a aprovada a integrada
  const m = o.metricas.j.entregas.find((e) => e.entrega === 'GM-10');
  assert.equal(m.sei, true, JSON.stringify(m));
  assert.equal(m.reprovacoes.por_categoria.contrato, 1, 'a categoria que o `veredito --categorias` gravou');
  assert.deepEqual([m.reprovacoes.total, m.reprovacoes.sem_categoria], [1, 0]);
  assert.deepEqual(m.rodadas, { tasks_aprovadas: 1, rodadas_ate_aprovar: 2, reprovadas_na_1a: 1 });
  assert.equal(m.aprovada_a_integrada.tasks, 1);
  assert.ok(m.com_agente_s > 0, 'o tempo com agente vem do `concluir` e do `veredito`');
  assert.equal(o.metricasNaoGravou, true, 'o `metricas` só lê');
});

// ═══ 2. a entrega encerrada pelo dono e reaberta ═══════════════════════════════════════════════════════════════════════════════════════

const T = (id) => ({ id, deps: [], arquivos: [`src/${id}.txt`] });
const PR_DA_ENTREGA = () => ({ number: 12, state: 'MERGED', baseRefName: 'main', headRefName: 'enabler/GM-10-loop', title: 'feat(GM-10): x', mergedAt: new Date(Date.now() - 600e3).toISOString() });
/** A GM-10 com a T1 integrada e a T2 por fazer, base `main` em `origin/HEAD`; o ambiente do dono tem o `gh` falso com a PR 12. */
function entregaComUmaPorFazer() {
  const amb = ambiente({ plano: planoDe([T('T1'), T('T2')]) });
  comOrigin(amb, { entrega: { politica: 'sob_demanda', base: 'main' } });
  amb.semear([...IMPL_E('T1'), ['task.iniciada', { task: 'T1', papel: 'revisor' }], APROVA_E('T1'), INTEGRA_E('T1')]);
  const env = { ...amb.env, PATH: `${GH_FIXTURE}:${amb.env.PATH}`, GH_PRS_EXTRA: JSON.stringify([PR_DA_ENTREGA()]) };
  return { amb, env };
}
const encerradaEReaberta = () => {
  const { amb, env } = entregaComUmaPorFazer();
  const o = { amb };
  o.antes = amb.cli(['proxima', '--vivos', '0']);
  o.encerrar = hookDoDono(script('comando-dono.mjs'), 'encerrar', 'GM-10 12', amb.dir, env);
  o.espera = amb.cli(['proxima', '--vivos', '0']);
  o.reabrir = hookDoDono(script('comando-dono.mjs'), 'reabrir-entrega', 'GM-10', amb.dir, env);
  o.depois = amb.cli(['proxima', '--vivos', '0']);
  o.tipos = amb.tipos();
  return o;
};

test('fumaca-gm28-encerrada-e-reaberta: entrega encerrada pelo hook do dono ⇒ o `proxima` espera com `entrega_encerrada` e diz a via e o comando de reabrir; reaberta, volta a despachar', () => {
  const o = uma('encerrada', encerradaEReaberta);
  // antes: a T2 por fazer, o `proxima` despacha
  assert.equal(o.antes.j.acao.tipo, 'despachar', o.antes.out);
  assert.deepEqual(o.antes.j.acao.itens.map((i) => i.task), ['T2']);
  // o dono encerra pelo hook real: grava, sem recusa
  assert.equal(o.encerrar.rc, 0, o.encerrar.out);
  assert.notEqual(o.encerrar.j?.decision, 'block', o.encerrar.out);
  assert.match(o.encerrar.texto, /Entrega GM-10 encerrada pelo dono \(PR #12\)/);
  // encerrada, com a T2 ainda por fazer: espera, nunca despacha; o aviso diz a PR, a via e o comando
  assert.deepEqual(o.espera.j.acao, { tipo: 'esperar', motivo: 'entrega_encerrada' });
  assert.equal(o.espera.j.acao.itens, undefined, 'nenhuma task para despachar');
  assert.deepEqual(o.espera.j.aviso, ['a entrega GM-10 já está encerrada (PR #12, via dono): não há o que concluir, despachar nem integrar; para voltar a trabalhar nela, o dono digita /gabarito-mestre:reabrir-entrega GM-10']);
  // o comando que o aviso manda digitar, pelo hook real, reabre; o `proxima` volta a despachar a T2, sem o aviso
  assert.equal(o.reabrir.rc, 0, o.reabrir.out);
  assert.notEqual(o.reabrir.j?.decision, 'block', o.reabrir.out);
  assert.equal(o.depois.j.acao.tipo, 'despachar', o.depois.out);
  assert.deepEqual(o.depois.j.acao.itens.map((i) => i.task), ['T2']);
  assert.equal(o.depois.j.aviso, undefined);
  assert.deepEqual(o.tipos.filter((t) => t.startsWith('entrega.')), ['entrega.encerrada', 'entrega.reaberta']);
});

// ═══ 3. o git que não roda ═══════════════════════════════════════════════════════════════════════════════════════════════════════════

const LICENCA = 'Agreeing to the Xcode/iOS license requires admin privileges, please run “sudo xcodebuild -license” and then retry this command.';
/** Uma pasta com um `git` falso que sai 69 com a mensagem da licença; devolve o PATH do filho (só ela mais o do sistema: o `node` vai por caminho absoluto). */
function pathComGitParado() {
  const bin = join(realpathSync(mkdtempSync(join(tmpdir(), 'gm28-git-parado-'))), 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nprintf '%s\\n' '${LICENCA}' >&2\nexit 69\n`);
  chmodSync(join(bin, 'git'), 0o755);
  return `${bin}:/usr/bin:/bin`;
}
const pastaQualquer = () => realpathSync(mkdtempSync(join(tmpdir(), 'gm28-pasta-')));
/** O `/liberar` do dono, pelo hook real, numa pasta e com o PATH dados. */
function liberarDoDono(arquivo, cwd, path) {
  const env = { PATH: path, HOME: tmpdir(), GIT_CEILING_DIRECTORIES: dirname(cwd) };
  return hookDoDono(arquivo, 'liberar', 'T1', cwd, env);
}
const gitParado = () => ({ parado: liberarDoDono(script('liberar-teto.mjs'), pastaQualquer(), pathComGitParado()), foraDeRepo: liberarDoDono(script('liberar-teto.mjs'), pastaQualquer(), process.env.PATH) });

test('fumaca-gm28-git-parado: com o git parado pela licença, a recusa do `/liberar` do dono diz a causa e o comando, nunca "não é um repositório"; a pasta que não é repositório segue `fora_de_repo`', () => {
  const o = uma('git-parado', gitParado);
  assert.equal(o.parado.rc, 0, o.parado.out);
  assert.equal(o.parado.j.decision, 'block');
  assert.match(o.parado.texto, /^Liberação recusada: git_indisponivel: /);
  assert.match(o.parado.texto, /Xcode\/iOS license requires admin privileges/, 'a causa vem do stderr do git');
  assert.match(o.parado.texto, /sudo xcodebuild -license/, 'o comando que conserta');
  assert.doesNotMatch(o.parado.texto, /fora_de_repo|não é um repositório/);
  assert.equal(o.foraDeRepo.j.decision, 'block');
  assert.match(o.foraDeRepo.texto, /^Liberação recusada: fora_de_repo: não é um repositório git/);
});

// ═══ 4. a volta à 2.8.5 ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════

const ATUALIZAR = /^atualizar o plugin \(instalado: 2\.8\.5\): o diário tem evento de uma versão mais nova/;

test('volta-2-8-5: o `loop.mjs` da tag da 2.8.5 lê o diário das cenas, com os 2 tipos novos, sem `diario_invalido`; e o que a seção "Volta" do CHANGELOG [2.9.0] diz que a 2.8.5 faz, ela faz', (t) => {
  const v = pluginDa285();
  if (v === null) return t.skip(`a tag ${TAG_2_8_5} não existe neste clone`);
  const f = uma('fluxo', fluxo);
  const e = uma('encerrada', encerradaEReaberta);
  // a 2.8.5 lê o diário do fluxo (com `review.categorias` e `veredito.entrega`): responde com ação, sem `diario_invalido`, e manda atualizar o plugin
  const lido = loopDa285(v, f.amb, ['proxima', '--vivos', '0']);
  assert.doesNotMatch(lido.saida, /diario_invalido/, `diario_invalido na 2.8.5: ${lido.saida.slice(0, 300)}`);
  assert.ok(lido.j?.acao !== undefined, `a 2.8.5 respondeu sem ação: ${lido.saida.slice(0, 200)}`);
  const pedido = (lido.j?.lote ?? []).find((i) => ATUALIZAR.test(i.motivo ?? ''));
  assert.ok(pedido !== undefined && pedido.nivel === 'dono', `a 2.8.5 não pede ao dono atualizar o plugin: ${lido.saida.slice(0, 400)}`);
  assert.deepEqual(pedido.acoes, [{ rotulo: 'atualizar', comando: '/plugin' }]);
  // o diário da entrega encerrada e reaberta também se lê
  const lidoE = loopDa285(v, e.amb, ['proxima', '--vivos', '0']);
  assert.doesNotMatch(lidoE.saida, /diario_invalido/, lidoE.saida.slice(0, 300));
  assert.equal(lidoE.j?.acao?.tipo, 'despachar', 'reaberta, a 2.8.5 também despacha a T2');
  // "o `proxima` que manda concluir ou despachar entrega encerrada": a 2.8.5 não espera
  const enc = entregaComUmaPorFazer();
  assert.equal(hookDoDono(script('comando-dono.mjs'), 'encerrar', 'GM-10 12', enc.amb.dir, enc.env).rc, 0);
  const velhaEncerrada = loopDa285(v, enc.amb, ['proxima', '--vivos', '0']);
  assert.equal(velhaEncerrada.j?.acao?.tipo, 'despachar', `a 2.8.5 não despachava entrega encerrada: ${velhaEncerrada.saida.slice(0, 300)}`);
  assert.equal(enc.amb.cli(['proxima', '--vivos', '0']).j?.acao?.motivo, 'entrega_encerrada', 'controle: a 2.9.0 espera a mesma entrega');
  // "o `concluir` sem a checagem rápida": a 2.8.5 ignora `gates.rapidos` e grava a task com o lint vermelho
  const ambR = ambiente({ config: comRapidos, plano: UMA_TASK() });
  ok(ambR, ['abrir', 'T1']); paraAntiga(ambR, 'T1'); ok(ambR, ['iniciar', 'T1', 'implementador']);
  ambR.commitNaWt('T1', 'src/t1.txt', 'ERRO\n');
  const velhoConcluir = loopDa285(v, ambR, ['concluir', 'T1']);
  assert.equal(velhoConcluir.rc, 0, velhoConcluir.saida.slice(0, 300));
  assert.ok(ambR.tipos().includes('task.concluida'), 'a 2.8.5 gravou o concluir com o lint vermelho');
  // "a categoria, o review da entrega e as métricas": a 2.8.5 não tem os comandos nem a flag (uso, rc 2)
  for (const args of [['veredito-entrega', 'APROVADO'], ['metricas']]) assert.equal(loopDa285(v, ambR, args).j?.erro, 'uso', `a 2.8.5 não tem ${args[0]}`);
  assert.equal(loopDa285(v, ambR, ['veredito', 'T1', 'REPROVADO', '1', '0', '1', '--categorias', 'contrato']).j?.erro, 'uso', 'a 2.8.5 não tem --categorias');
  // "a mensagem 'não é um repositório' com o git parado": a 2.8.5 diz fora_de_repo
  const velhoLiberar = liberarDoDono(v.script('liberar-teto.mjs'), pastaQualquer(), pathComGitParado());
  assert.equal(velhoLiberar.j?.decision, 'block', velhoLiberar.out);
  assert.match(velhoLiberar.texto, /fora_de_repo: não é um repositório git \(.*Xcode\/iOS license requires admin privileges/, 'a 2.8.5 chama o git parado pela licença de "não é um repositório"');
  assert.doesNotMatch(velhoLiberar.texto, /git_indisponivel/);
  // "nenhum tipo novo além dos 2": todo tipo do diário das cenas, salvo os 2 da 2.9.0, existe na 2.8.5 (o nome do tipo; campo novo em tipo antigo é conferido no diff de formas.ts, não aqui)
  const formas = spawnSync('git', ['show', `${TAG_2_8_5}:plugins/gabarito-mestre/gates/src/formas.ts`], { cwd: RAIZ, encoding: 'utf8' }).stdout;
  const TIPOS_2_9_0 = ['review.categorias', 'veredito.entrega'];
  assert.deepEqual(TIPOS_EVENTO.filter((x) => TIPOS_2_9_0.includes(x)), TIPOS_2_9_0, 'os 2 tipos da 2.9.0 existem');
  for (const tipo of new Set([...TIPOS_EVENTO, ...f.tipos, ...e.tipos].filter((x) => !TIPOS_2_9_0.includes(x)))) assert.ok(formas.includes(`'${tipo}'`), `o evento ${tipo} não existe na 2.8.5`);
  for (const tipo of TIPOS_2_9_0) assert.equal(formas.includes(`'${tipo}'`), false, `${tipo} já existia na 2.8.5`);
});

// ═══ 5. nenhum comando do ESPEC responde `nao_implementado` ═════════════════════════════════════════════════════════════════════════════

test('nenhum-comando-vazio: no fim da entrega nenhum comando do ESPEC do CLI responde `nao_implementado`, conferido pelo CLI real', () => {
  const amb = ambiente({ plano: UMA_TASK() });
  const comandos = Object.keys(ESPEC_DO_CLI);
  assert.ok(comandos.length >= 34 && comandos.includes('veredito-entrega') && comandos.includes('metricas'), `${comandos.length} comandos no ESPEC`);
  const vazios = [];
  for (const [nome, spec] of Object.entries(ESPEC_DO_CLI)) {
    const argv = [nome, ...(spec.subs ? [spec.subs[0]] : []), ...Array.from({ length: spec.pos ?? 0 }, () => 'x')];
    for (const flag of spec.obrig ?? []) argv.push(`--${flag}`, 'x');
    const r = spawnSync(process.execPath, [script('loop.mjs'), ...argv], { cwd: amb.dir, encoding: 'utf8', env: amb.env, timeout: 60_000 });
    if (/nao_implementado/.test(`${r.stdout}${r.stderr}`)) vazios.push(argv.join(' '));
  }
  assert.deepEqual(vazios, [], 'comando que ainda responde nao_implementado');
});
