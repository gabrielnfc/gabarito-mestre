/**
 * Fumaça sem LLM da 2.8.4 (GM-35 T11, REQ-REG-5, REQ-REL-1, REQ-SES-1, REQ-TET-2): três caminhos do que a 2.8.4 corrige, pelos SCRIPTS REAIS (`prompt-dono.sh`, `guarda.js`, `relogio.mjs`,
 * `cartao-sessao.mjs`, `loop.mjs`), num repositório descartável e sem nenhuma sessão do `claude`. O esperado vem do que a spec manda (REQ-*) e da saída do próprio CLI: o teste só
 * executa o que o `proxima` e a recusa do `veredito` dizem. Os helpers vêm da fumaça da GM-34 por cópia (aquele arquivo não muda).
 *
 *   fumaca-gm35-relogio-nao-e-dono           o texto do turno do relógio (a volta real do `relogio.mjs`, o texto do mod), pelo `prompt-dono.sh` real, não grava a marca do dono: a pergunta sem motivo segue
 *                                            negada pela guarda real; o prompt humano seguinte a libera
 *   fumaca-gm35-vaga-com-ps-lento            pelo hook de início real (`cartao-sessao.mjs --hook`), `ps` que falha 1 vez ⇒ a sessão vira dona; `ps` que falha sempre ⇒ recusa com `processo_ilegivel`
 *   fumaca-gm35-revisor-morre-depois-do-sha  a saída do `sha_diferente` e a morte do revisor novo, seguindo o `proxima`, chegam ao APROVADO sem `/liberar` (a 2.8.3 parava em `nao_conseguiu`)
 *   volta-2-8-3                              o `loop.mjs` da tag `gabarito-mestre--v2.8.3` lê o diário das fumaças sem `diario_invalido`; e a 2.8.3 faz o que a seção "Volta" do CHANGELOG diz
 * NÃO COBRE: o `claude` real (`ps` e `claude` do relógio são de mentira), o turno do relógio dentro do mod (`mod/test`), o `/clear` real. Sem a tag no clone (o job `gates` do ci.yml não a traz) a `volta-2-8-3` sai como `skip`.
 * Mutações: gates/test/mutacoes/gm35-t11.json. Entra em `npm test`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { TIPOS_EVENTO } from '../dist/formas.js';
import { PREFIXO_RELOGIO } from '../dist/pouso.js';
import * as V from '../dist/vaga.js';
import { textoDoRelogio } from '../../mod/gabarito.mjs';
import { montar, rodar, eventosDe } from './_adaptador-helpers.mjs';
import { ambiente, novoTmp, planoDe } from './_loop-cli-helpers.mjs';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = join(GATES, '..');
const RAIZ = join(GATES, '..', '..', '..');
const script = (n) => join(GATES, 'scripts', n);
const json = (txt) => { try { return JSON.parse(String(txt).trim().split('\n').at(-1)); } catch { return null; } };
const UMA_TASK = () => planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]);
/** Cada caminho roda 1 vez por arquivo, na ordem em que o 1º teste que o pede chega. */
const feitos = new Map();
const uma = (nome, faz) => { if (!feitos.has(nome)) feitos.set(nome, faz()); return feitos.get(nome); };
const ok = (amb, args, extra = {}) => { const r = amb.cli(args, { extra }); assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`); return r.j; };

// ═══ o plugin da 2.8.3, extraído da tag ═══════════════════════════════════════════════════════════════════════════════════════════════

const TAG_2_8_3 = 'gabarito-mestre--v2.8.3';
let velha; // undefined: ainda não extraiu; null: a tag não existe neste clone
/** Hooks e gates da 2.8.3 numa pasta temporária (hooks, scripts, lib, dist e package.json da tag): `{plugin, gates, loop, guarda}`, ou `null` sem a tag. */
function pluginDa283() {
  if (velha !== undefined) return velha;
  const base = 'plugins/gabarito-mestre';
  const arquivo = spawnSync('git', ['archive', '--format=tar', TAG_2_8_3, `${base}/hooks`, ...['scripts', 'lib', 'dist', 'package.json'].map((x) => `${base}/gates/${x}`)], { cwd: RAIZ, maxBuffer: 256 * 1024 * 1024 });
  if (arquivo.status !== 0) return (velha = null);
  const pasta = novoTmp('gm35-v283-');
  const tar = spawnSync('tar', ['-x', '-C', pasta], { input: arquivo.stdout });
  const plugin = join(pasta, base);
  const gates = join(plugin, 'gates');
  return (velha = tar.status === 0 ? { plugin, gates, loop: join(gates, 'scripts', 'loop.mjs'), guarda: join(gates, 'dist', 'guarda.js') } : null);
}
/** Um comando do `loop.mjs` da 2.8.3 sobre o repositório de `dir`; `null` sem a tag. */
function rodaDa283(dir, env, args) {
  const v = pluginDa283();
  if (v === null) return null;
  const r = spawnSync(process.execPath, [v.loop, ...args], { cwd: dir, encoding: 'utf8', env });
  return { rc: r.status, j: json(r.stdout), saida: `${r.stdout}${r.stderr}` };
}

// ═══ 1. o turno do relógio não é o dono ═══════════════════════════════════════════════════════════════════════════════════════════════

const SESSAO_R = 'sR';
const PID_R = 900001;
/** `ps` e `claude` de mentira, num PATH só deles: o processo que chama o `ps` aparece como filho do `claude` da sessão R. */
function ferramentas() {
  const dir = novoTmp('gm35-ferr-');
  writeFileSync(join(dir, 'eu'), String(PID_R));
  writeFileSync(join(dir, 'tabela'), `${PID_R} 1 Fri Dec 25 10:00:01 2026 claude\n`);
  writeFileSync(join(dir, 'agentes.json'), '[]');
  writeFileSync(join(dir, 'ps'), `#!/bin/sh\necho "$PPID $(cat '${join(dir, 'eu')}') Fri Dec 25 09:00:00 2026 node"\ncat '${join(dir, 'tabela')}'\n`);
  writeFileSync(join(dir, 'claude'), `#!/bin/sh\ncat '${join(dir, 'agentes.json')}'\n`);
  for (const f of ['ps', 'claude']) chmodSync(join(dir, f), 0o755);
  return dir;
}

/** As linhas que a volta REAL do `relogio.mjs` devolve para uma entrega toda integrada (a ação é `concluir`): é o que o mod põe no texto do turno. */
function linhasDoRelogio() {
  const dir = ferramentas();
  const amb = ambiente({ config: { gates: { suites: ["echo '# pass 1'"] }, loop: { slots: 2 }, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } }, plano: UMA_TASK() });
  const extra = { PATH: `${dir}:${amb.env.PATH}`, CLAUDE_CODE_SESSION_ID: SESSAO_R, GABARITO_ESTADO_DIR: join(dir, 'estado') };
  const cli = (a) => ok(amb, a, extra);
  cli(['abrir', 'T1']); cli(['iniciar', 'T1', 'implementador']);
  amb.commitNaWt('T1', 'src/t1.txt');
  for (const a of [['concluir', 'T1'], ['iniciar', 'T1', 'revisor'], ['veredito', 'T1', 'APROVADO', '1', '0', '0'], ['integrar', 'T1']]) cli(a);
  amb.fechar();
  const r = spawnSync(process.execPath, [script('relogio.mjs'), 'volta'], { cwd: amb.dir, encoding: 'utf8', env: { ...amb.env, ...extra }, input: JSON.stringify({ agentes: [], propria: SESSAO_R, ocupada: false }) });
  return { rc: r.status, j: json(r.stdout), saida: `${r.stdout}${r.stderr}`, amb, extra };
}

const PLANO_DO_HOOK = { entrega: 'GM-10', spec: 'docs/spec.md', tasks: [{ id: 'T1', deps: [], arquivos: ['a.txt'], reqs: ['REQ-A-1'] }] };
/** O repositório de um loop ativo (a entrega da branch tem `plano.json`), onde a marca do dono vale. */
function repoComLoop() {
  const repo = montar({ branch: 'feat/GM-10-x' });
  mkdirSync(join(repo, 'docs'), { recursive: true });
  writeFileSync(join(repo, 'docs', 'spec.md'), '# Spec\n\n**REQ-A-1 Limite.** x\n');
  mkdirSync(join(repo, '.harness', 'entregas', 'GM-10'), { recursive: true });
  writeFileSync(join(repo, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify(PLANO_DO_HOOK));
  return repo;
}
/** O `prompt-dono.sh` de `plugin` como o Claude Code o chama no `UserPromptSubmit`: JSON no stdin, `CLAUDE_PROJECT_DIR` e `CLAUDE_PLUGIN_ROOT` no ambiente. */
function prompt(plugin, repo, texto, sessao = 's1') {
  const env = { ...process.env, GABARITO_AVISO_UPDATE: '0', CLAUDE_PROJECT_DIR: repo, CLAUDE_PLUGIN_ROOT: plugin };
  const r = spawnSync('bash', [join(plugin, 'hooks', 'prompt-dono.sh')], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: sessao, cwd: repo, prompt: texto }), encoding: 'utf8', cwd: repo, env, timeout: 15000 });
  assert.equal(r.status, 0, r.stderr);
  return r;
}
const perguntar = (repo, opcoes = {}, sessao = 's1') => rodar(repo, 'AskUserQuestion', { questions: [{ question: 'Pode instalar?', header: 'Pode instalar?', options: [{ label: 'sim', description: 'sim' }, { label: 'não', description: 'não' }], multiSelect: false }] }, { session_id: sessao }, opcoes);
const marcasDoDono = (repo) => eventosDe(repo).flatMap((f) => f.texto.split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter((e) => e.tipo === 'dono.prompt');

/** A cena inteira com um plugin (o de hoje ou o da 2.8.3): o turno do relógio, depois o prompt humano. */
function turnoDoRelogio(plugin, opcoes, texto) {
  const repo = repoComLoop();
  const o = { texto };
  o.semMarca = perguntar(repo, opcoes).decisao;
  prompt(plugin, repo, texto);
  o.depoisDoRelogio = { marcas: marcasDoDono(repo).length, pergunta: perguntar(repo, opcoes).decisao };
  prompt(plugin, repo, 'instala o gabarito neste repo');
  o.depoisDoHumano = { marcas: marcasDoDono(repo).length, pergunta: perguntar(repo, opcoes).decisao };
  o.repo = repo;
  return o;
}
const relogioDeHoje = () => {
  const l = uma('linhas', linhasDoRelogio);
  return turnoDoRelogio(PLUGIN, {}, textoDoRelogio(l.j.linhas));
};

test('fumaca-gm35-relogio-nao-e-dono: o texto do turno do relógio (a volta real do `relogio.mjs`), pelo `prompt-dono.sh` real, não grava a marca do dono, e a pergunta sem motivo segue negada pela guarda real; o prompt humano seguinte a libera', () => {
  const l = uma('linhas', linhasDoRelogio);
  assert.equal(l.rc, 0, l.saida);
  assert.deepEqual({ ok: l.j.ok, fala: l.j.fala, abrir: l.j.abrir }, { ok: true, fala: true, abrir: true }, 'a volta real do relógio abre o turno');
  assert.match(l.j.linhas[0], /há ação pronta: concluir\./);
  const o = uma('relogio-hoje', relogioDeHoje);
  assert.ok(o.texto.startsWith(PREFIXO_RELOGIO), 'o mod monta o texto com o prefixo do núcleo');
  assert.ok(o.texto.includes(l.j.linhas[0]), 'o texto leva a linha que o relógio disse');
  assert.equal(o.semMarca, 'deny', 'controle: sem marca nenhuma a pergunta sem motivo é negada');
  assert.deepEqual(o.depoisDoRelogio, { marcas: 0, pergunta: 'deny' }, 'o turno do relógio não grava `dono.prompt` e a pergunta segue negada');
  assert.deepEqual(o.depoisDoHumano, { marcas: 1, pergunta: undefined }, 'o prompt humano seguinte grava a marca e libera a pergunta');
});

// ═══ 2. vaga com `ps` lento ═══════════════════════════════════════════════════════════════════════════════════════════════════════════

const AGORA = '2026-09-24T12:00:00Z';
/**
 * Um `ps` falso na frente do PATH, só durante `fn`. `passos`: o que cada chamada faz, na ordem (`real` = o `ps` de verdade, `falha` = rc 1); passada a lista, vale o último.
 * Cada chamada vai para o `log`.
 */
function comPs(passos, fn) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gm35-t11-ps-')));
  writeFileSync(join(dir, 'passos'), `${passos.join('\n')}\n`);
  writeFileSync(join(dir, 'ps'), `#!/bin/sh
D="${dir}"
echo "$*" >> "$D/log"
N=$(wc -l < "$D/log" | tr -d ' ')
P=$(sed -n "\${N}p" "$D/passos")
[ -z "$P" ] && P=$(tail -n 1 "$D/passos")
case "$P" in
  falha) exit 1 ;;
  *) exec /bin/ps "$@" ;;
esac
`);
  chmodSync(join(dir, 'ps'), 0o755);
  const chamadas = () => { try { return readFileSync(join(dir, 'log'), 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } };
  return fn(chamadas, `${dir}:${process.env.PATH}`);
}

/** A pasta de estado com a vaga registrada e a reserva ocupada pela regente deste processo. */
function ambienteDeVaga() {
  const estado = realpathSync(mkdtempSync(join(tmpdir(), 'gm35-t11-est-')));
  const token = randomBytes(24).toString('hex');
  assert.equal(V.criarExclusivo(V.arqRegistro(estado, 'vaga-a'), { apelido: 'vaga-a', raiz: '/x/clone', conta: '/x/conta', recursos: [], mcp: null, em: Date.now() }), true);
  const r = V.mudarReserva('vaga-a', { GABARITO_ESTADO_DIR: estado }, () => ({
    token, nome: 'GM-99 validação', entrega: 'GM-99', em: Date.now(), prazo: Date.now() + 600000, tentativas: 1, ids: [],
    regente: { sessao: 'regente-1', pid: process.pid, inicio: V.inicioDoProcesso(process.pid), entrega: 'GM-99', repo: '/x/regente', conta: '/x/conta' },
  }));
  assert.equal(r.ok && r.mudou, true);
  return { estado, token, env: { GABARITO_ESTADO_DIR: estado, GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: token }, posses: () => readdirSync(estado).filter((n) => /\.posse\./.test(n)) };
}

/** O hook de início real (`cartao-sessao.mjs --hook`) da sessão de vaga `a`, com o `path` dado. */
function hookDeInicio(dir, a, entrada, path) {
  const e = { ...V.semVaga(process.env), GABARITO_INSTALLED_PLUGINS: '/nao/existe.json', ...a.env, GABARITO_PID_RAIZ: String(process.pid), PATH: path };
  delete e.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [script('cartao-sessao.mjs'), '--hook', '--root', dir, '--plugin-root', PLUGIN, '--agora', AGORA], { cwd: dir, input: JSON.stringify(entrada), encoding: 'utf8', env: e, timeout: 40000 });
  const j = json(r.stdout);
  return { code: r.status, stderr: r.stderr, ctx: j?.hookSpecificOutput?.additionalContext, msg: j?.systemMessage };
}

function vagaComPsLento() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gm35-t11-repo-')));
  const entrada = { session_id: 'dona1111-aaaa', source: 'startup' };
  const o = {};
  const a = ambienteDeVaga();
  o.falha1 = comPs(['falha', 'real'], (chamadas, path) => ({ ...hookDeInicio(dir, a, entrada, path), n: chamadas() }));
  o.posseDepois1 = V.lerPosseDoToken(a.estado, 'vaga-a', a.token);
  const b = ambienteDeVaga();
  o.falhaSempre = comPs(['falha'], (chamadas, path) => ({ ...hookDeInicio(dir, b, entrada, path), n: chamadas() }));
  o.posses = b.posses();
  return o;
}

test('fumaca-gm35-vaga-com-ps-lento: pelo hook de início real, `ps` que falha 1 vez ⇒ a sessão vira dona; `ps` que falha sempre ⇒ recusa com `processo_ilegivel` e sem posse', () => {
  const o = uma('vaga', vagaComPsLento);
  assert.equal(o.falha1.code, 0, o.falha1.stderr);
  assert.doesNotMatch(o.falha1.ctx ?? '', /sessão recusada/, 'a sessão não foi recusada');
  assert.equal(o.falha1.n, 2, 'a 1ª leitura falhou, a repetição leu: 2 chamadas');
  assert.equal(o.posseDepois1.pid, process.pid, 'a posse é desta sessão: ela virou dona');
  assert.equal(o.posseDepois1.sessao, 'dona1111-aaaa');
  assert.equal(o.falhaSempre.code, 0, o.falhaSempre.stderr);
  assert.equal(o.falhaSempre.ctx.split('\n')[0], 'sessão recusada: não deu para ler o processo desta sessão; a vaga vaga-a não foi tomada; encerre');
  assert.match(o.falhaSempre.ctx.split('\n')[1], /^motivo: processo_ilegivel\. Não grave nada nesta sessão\.$/);
  assert.doesNotMatch(o.falhaSempre.ctx, /dona/, 'o texto não diz que a vaga tem dona');
  assert.equal(o.falhaSempre.n, 2, '1 leitura e 1 repetição, nunca 3');
  assert.deepEqual(o.posses, [], 'nenhuma posse gravada');
});

// ═══ 3. o revisor morre depois do `sha_diferente` ═════════════════════════════════════════════════════════════════════════════════════

function revisorMorreDepoisDoSha() {
  const amb = ambiente({ plano: UMA_TASK() });
  const cli = (a) => ok(amb, a);
  const proxima = () => cli(['proxima', '--vivos', '0']).acao;
  const o = {};
  cli(['abrir', 'T1']); cli(['iniciar', 'T1', 'implementador']);
  amb.commitNaWt('T1', 'src/t1.txt');
  cli(['concluir', 'T1']); cli(['iniciar', 'T1', 'revisor']);
  o.visto = amb.topo('wt/GM-10-T1');
  // o HEAD anda depois do `iniciar` do revisor: o APROVADO dele é recusado, e a recusa diz a saída
  amb.commitNaWt('T1', 'src/t1.txt', 'depois do iniciar do revisor\n');
  o.novo = amb.topo('wt/GM-10-T1');
  const recusa = amb.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0']);
  o.recusa = { rc: recusa.rc, erro: recusa.j?.erro, mensagem: recusa.j?.mensagem ?? '' };
  o.comandos = [...o.recusa.mensagem.matchAll(/`loop\.mjs ([^`]+)`/g)].map((m) => m[1]);
  for (const c of o.comandos) cli(c.split(' '));
  o.inicioDoRevisor = amb.eventos().filter((e) => e.tipo === 'task.iniciada' && e.dados.papel === 'revisor').at(-1)?.dados.sha ?? null;
  // o revisor novo morre: o `proxima` manda retomar (a 2.8.3 parava)
  o.morte = proxima();
  o.morteDa283 = rodaDa283(amb.dir, amb.env, ['proxima', '--vivos', '0']);
  cli(['reabrir', o.morte.task]);
  const despacho = proxima();
  o.despacho = { tipo: despacho.tipo, itens: despacho.itens.map((i) => [i.task, i.papel]) };
  cli(['iniciar', despacho.itens[0].task, despacho.itens[0].papel]);
  const veredito = amb.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0']);
  o.veredito = { rc: veredito.rc, out: `${veredito.out}${veredito.err}` };
  o.final = proxima();
  o.eventos = amb.eventos();
  o.amb = amb;
  return o;
}

test('fumaca-gm35-revisor-morre-depois-do-sha: a saída do `sha_diferente` e a morte do revisor novo, seguindo o `proxima`, chegam ao APROVADO sem `/liberar`; só retomadas, e o loop não para', () => {
  const o = uma('revisor', revisorMorreDepoisDoSha);
  assert.notEqual(o.visto, o.novo, 'o HEAD andou depois do `iniciar` do revisor');
  assert.deepEqual([o.recusa.rc, o.recusa.erro], [1, 'sha_diferente']);
  assert.deepEqual(o.comandos, ['reabrir T1', 'concluir T1 --motivo gate', 'iniciar T1 revisor'], o.recusa.mensagem);
  assert.equal(o.inicioDoRevisor, o.novo, 'o revisor da saída recebe o commit novo');
  assert.deepEqual([o.morte.tipo, o.morte.task], ['retomar', 'T1'], 'o revisor novo morreu: o `proxima` manda retomar, não parar');
  assert.deepEqual(o.despacho, { tipo: 'despachar', itens: [['T1', 'revisor']] });
  assert.equal(o.veredito.rc, 0, o.veredito.out);
  assert.equal(o.eventos.filter((e) => e.tipo === 'review.veredito').at(-1).dados.sha, o.novo, 'o APROVADO vale para o commit que o revisor viu');
  assert.deepEqual([o.final.tipo, o.final.tasks], ['integrar', ['T1']], 'a task aprovada segue para o `integrar`');
  const origens = o.eventos.filter((e) => e.tipo === 'task.reaberta').map((e) => e.dados.origem);
  assert.deepEqual(origens, ['retomada', 'retomada'], 'só retomadas: nenhum `/liberar` do dono nem da Sombra');
  assert.equal(o.eventos.some((e) => e.tipo === 'loop.parar'), false, 'o loop não parou');
});

// ═══ 4. a volta à 2.8.3 ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════

test('volta-2-8-3: o `loop.mjs` da tag da 2.8.3 lê o diário das fumaças sem `diario_invalido`; e o que a seção "Volta" do CHANGELOG diz que a 2.8.3 faz, ela faz', async (t) => {
  const r = uma('revisor', revisorMorreDepoisDoSha);
  const l = uma('linhas', linhasDoRelogio);
  const d = uma('relogio-hoje', relogioDeHoje);
  const v = pluginDa283();
  if (v === null || r.morteDa283 === null) return t.skip(`a tag ${TAG_2_8_3} não existe neste clone`);
  const antigas = [
    ['revisor (o diário da saída do sha_diferente)', r.morteDa283],
    ['relógio (a entrega toda integrada)', rodaDa283(l.amb.dir, { ...l.amb.env, ...l.extra }, ['proxima', '--vivos', '0'])],
    ['relógio (o diário com a marca do dono)', rodaDa283(d.repo, { ...process.env, CLAUDE_PROJECT_DIR: d.repo }, ['proxima', '--vivos', '0'])],
  ];
  for (const [nome, x] of antigas) {
    assert.equal(x.rc, 0, `${nome}: a 2.8.3 recusou o diário: ${x.saida.slice(0, 300)}`);
    assert.doesNotMatch(x.saida, /diario_invalido/, `${nome}: diario_invalido na 2.8.3`);
    assert.ok(x.j?.acao !== undefined, `${nome}: a 2.8.3 respondeu sem ação: ${x.saida.slice(0, 200)}`);
  }
  // "a reentrega com commit novo volta a não devolver a vez": no ponto em que a 2.8.4 manda retomar, a 2.8.3 para em `nao_conseguiu`
  assert.deepEqual([r.morte.tipo, r.morteDa283.j.acao.tipo, r.morteDa283.j.acao.motivo], ['retomar', 'parar', 'nao_conseguiu']);
  // "o turno do relógio volta a gravar a marca do dono": a guarda e o hook da 2.8.3 sobre o mesmo texto
  const velho = turnoDoRelogio(v.plugin, { bin: v.guarda }, d.texto);
  assert.equal(velho.semMarca, 'deny', 'controle: sem marca a pergunta é negada');
  assert.deepEqual(velho.depoisDoRelogio, { marcas: 1, pergunta: undefined }, 'a 2.8.3 grava o turno do relógio como se fosse o dono, e a pergunta sem motivo passa');
  // "o cartão da vaga volta a dizer 'já tem dona' para o ps que não leu": o texto da 2.8.3 não tem a frase nova
  const cartao = spawnSync('git', ['show', `${TAG_2_8_3}:plugins/gabarito-mestre/gates/scripts/cartao-sessao.mjs`], { cwd: RAIZ, encoding: 'utf8' }).stdout;
  assert.match(cartao, /a vaga \$\{apelido\} já tem dona; encerre/);
  assert.doesNotMatch(cartao, /não deu para ler o processo desta sessão/);
  // "o `encerrar` volta a recusar a pasta sem diário e a lista de entregas": o `comando-dono.mjs` da 2.8.3 sobre a mesma entrada
  const velhoEncerrar = await import(pathToFileURL(join(v.gates, 'scripts', 'comando-dono.mjs')).href);
  const semDiario = montar({ branch: 'feat/GM-10-x' });
  mkdirSync(join(semDiario, '.harness', 'entregas', 'GM-10'), { recursive: true });
  writeFileSync(join(semDiario, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify(PLANO_DO_HOOK));
  const gh = () => { throw new Error('a 2.8.3 recusa antes de chamar o gh'); };
  const pasta = await velhoEncerrar.encerrarEntrega(semDiario, 'GM-10 5', 'dono', { gh });
  assert.deepEqual([pasta.ok, pasta.erro], [false, 'diario_invalido'], 'a 2.8.3 recusa a pasta sem diário, mesmo com plano.json');
  const lista = await velhoEncerrar.encerrarEntrega(semDiario, 'GM-10,GM-11 5', 'dono', { gh });
  assert.deepEqual([lista.ok, lista.erro], [false, 'id_invalido'], 'a 2.8.3 recusa a lista de entregas');
  // "o painel volta a dar 0 %, a recusar o título longo e a contar a integrada de sequência inválida como restante": a 2.8.3 não tem as 3 regras da leitura
  const dist283 = (n) => readFileSync(join(v.gates, 'dist', n), 'utf8');
  assert.equal(dist283('projeto.js').includes('semMedicao'), false, 'a 2.8.3 não tem "sem medição aqui"');
  assert.equal(dist283('projeto.js').includes('mas acaba em task.integrada'), false, 'a 2.8.3 não conta a integrada de sequência inválida');
  assert.equal(dist283('plano.js').includes('leitura'), false, 'a 2.8.3 recusa o título longo também na leitura do painel');
  // "a recusa da guarda volta sem o comando `mutacoes` e sem o nome do script"
  assert.equal(dist283('decidir.js').includes('entra por `loop.mjs mutacoes'), false, 'a 2.8.3 não diz o comando `mutacoes` na recusa');
  assert.equal(dist283('guarda.js').includes('O comando cita'), false, 'a 2.8.3 não diz o nome do script que casou');
  // "o painel volta à data por plano": a 2.8.3 não conhece o cache das datas
  assert.equal(readFileSync(join(v.gates, 'scripts', 'painel.mjs'), 'utf8').includes('gabarito-painel-datas.json'), false, 'a 2.8.3 não tem o cache das datas');
  // "nenhum evento novo": todo tipo do diário de hoje existe na 2.8.3 (a lista inteira e o que as fumaças gravaram)
  const formas = spawnSync('git', ['show', `${TAG_2_8_3}:plugins/gabarito-mestre/gates/src/formas.ts`], { cwd: RAIZ, encoding: 'utf8' }).stdout;
  // GM-28 T1: os 2 tipos da 2.9.0 saem da conta pelo nome; um 3º tipo novo, sem nome aqui, segue derrubando
  const TIPOS_2_9_0 = ['review.categorias', 'veredito.entrega'];
  for (const tipo of new Set([...TIPOS_EVENTO, ...r.eventos.map((x) => x.tipo)].filter((t) => !TIPOS_2_9_0.includes(t)))) assert.ok(formas.includes(`'${tipo}'`), `o evento ${tipo} não existe na 2.8.3`);
  assert.equal(existsSync(join(v.gates, 'scripts', 'relogio.mjs')), true, 'a 2.8.3 já tem o relógio: a volta não o tira');
});
