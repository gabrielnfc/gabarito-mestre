/**
 * Caminhada sem LLM da 2.8.1 (GM-32 T40, REQ-GRD-3, REQ-GRD-4, REQ-ESP-1, REQ-GAT-1, REQ-DNO-1): o que saiu da 2.8.0 funcionando junto, pelos ADAPTADORES REAIS (`pausa.mjs`, `sombra.mjs`, `loop.mjs`, `stop-loop.mjs`,
 * `painel.mjs`, `dist/guarda.js`, os hooks `pausa-dono.mjs` e `liberar-teto.mjs`) e por "sessões claude" que são processos node de nome `claude-*` (sessão real nunca; o `claude` do PATH é o FALSO).
 * Nenhum passo monta o diário à mão: cada evento sai de um comando ou de um hook. Cinco caminhos:
 *
 *  1. pausa: o orquestrador pausa (`pausa.mjs pausar`), a Sombra lê o brief e roda, os outros papéis não; o dono pausa por cima (hook `pausa-dono.mjs`), o CLI não o desfaz e a Sombra deixa de rodar;
 *  2. espera: `esperar` por 6 s cobre a task em voo (o `proxima` espera, o Stop cala, o painel mostra o AGUARDANDO); passado o prazo a espera vence sozinha e a task volta a ser retomada;
 *  3. `mutar` de um workflow: a mutação do arquivo protegido `.github/workflows/ci.yml` roda no espelho (o revisor passa pela guarda com o comando, e é negado com o Edit), morre e a worktree da task não muda;
 *  4. recursos da task: um `integrar` morto no meio da mutação deixa o banco falso sujo com a marca; o `integrar` de uma task SEM `recursos` não toca nele, o de uma task COM `recursos: [banco]` o restaura antes de medir;
 *  5. dona ilegível: `iniciar` com o `ps` que não se lê grava a dona com `pid` nulo; o `proxima` espera, a fila mostra o item ao dono, o `assumir` recusa, e o `/gabarito-mestre:liberar` digitado (hook `liberar-teto.mjs`) devolve a task ao `proxima`.
 * NÃO COBRE: o `claude` real, o `/clear` real, o mod desenhando o texto, o desktop (MA-5) e a sessão `-p` real (o hook a recusa por leitura do `ps`, provada em `liberar-teto.test.mjs` e `pausa-dono.test.mjs`).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projetoDe } from '../../lib/restauro.mjs';
import { ambiente, comOrigin, novoTmp, planoDe } from '../_loop-cli-helpers.mjs';
import { montar as montarRepo, rodar } from '../_adaptador-helpers.mjs';
import { FAKE_BIN, Pai } from '../fumaca-gm31/caminhada.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const GATES = join(AQUI, '..', '..');
const script = (n) => join(GATES, 'scripts', n);
const PS_ILEGIVEL = join(GATES, 'test', 'fixtures', 'gm27', 'ps-ilegivel');
const PAPEL = (n) => ({ agent_id: 'a1', agent_type: `gabarito-mestre:gabarito-${n}` });
const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const json = (txt) => { try { return JSON.parse(String(txt).trim().split('\n').at(-1)); } catch { return null; } };

/** As pastas do ambiente das "sessões claude" e o env de cada chamada (o `claude` falso na frente do PATH, a pasta de estado e a conta temporárias). */
function mundo(amb, prefixo) {
  const base = novoTmp(prefixo);
  const dir = (n) => { const p = join(base, n); mkdirSync(p, { recursive: true }); return p; };
  const [estado, fake, conta, home, bin] = ['estado', 'fake', 'conta', 'home', 'bin'].map(dir);
  writeFileSync(join(fake, 'modo'), 'normal');
  const m = { base, estado, bin };
  m.env = (sessao, extra = {}) => {
    const PATH = `${extra.PATH_ANTES === undefined ? '' : `${extra.PATH_ANTES}:`}${FAKE_BIN}:${amb.env.PATH}`;
    const primeiro = PATH.split(':').map((d) => join(d, 'claude')).find((f) => existsSync(f));
    if (primeiro !== join(FAKE_BIN, 'claude')) throw new Error('o primeiro claude do PATH tem de ser o falso: sessão real nunca em teste');
    const { PATH_ANTES: _p, ...resto } = extra;
    return { ...amb.env, PATH, HOME: home, GABARITO_ESTADO_DIR: estado, FAKE_CLAUDE_DIR: fake, CLAUDE_CONFIG_DIR: conta, CLAUDE_PROJECT_DIR: amb.dir, CLAUDE_CODE_SESSION_ID: sessao, ...resto };
  };
  m.pai = (nome) => new Pai({ base, bin }, nome);
  return m;
}

/** Fotografia de uma árvore sem `.git` (caminho → bytes ou alvo do link). */
function foto(raiz) {
  const r = {};
  const anda = (rel) => {
    for (const n of readdirSync(join(raiz, rel)).sort()) {
      if (n === '.git' && rel === '') continue;
      const p = join(rel, n);
      const st = lstatSync(join(raiz, p));
      if (st.isSymbolicLink()) r[p] = `-> ${readlinkSync(join(raiz, p))}`;
      else if (st.isDirectory()) anda(p);
      else r[p] = readFileSync(join(raiz, p), 'utf8');
    }
  };
  anda('');
  return r;
}

// ═══ 1. pausa ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

async function pausa() {
  const repo = montarRepo({ branch: 'feat/GM-10-x' });
  mkdirSync(join(repo, 'docs'), { recursive: true });
  writeFileSync(join(repo, 'docs', 'spec.md'), '# Spec\n\n**REQ-A-1 Limite.** texto\n');
  mkdirSync(join(repo, '.harness', 'entregas', 'GM-10'), { recursive: true });
  writeFileSync(join(repo, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify({ entrega: 'GM-10', spec: 'docs/spec.md', tasks: [{ id: 'T1', deps: [], arquivos: ['a.txt'], reqs: ['REQ-A-1'] }] }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' };
  const cli = (s, args) => { const r = spawnSync(process.execPath, [script(s), ...args], { cwd: repo, encoding: 'utf8', env }); return { rc: r.status, j: json(r.stdout), out: r.stdout }; };
  const arquivo = () => (existsSync(join(repo, '.harness', 'PAUSAR')) ? JSON.parse(readFileSync(join(repo, '.harness', 'PAUSAR'), 'utf8')) : null);
  const o = {};
  const pausar = cli('pausa.mjs', ['pausar', '--motivo', 'espera do dono']);
  o.orquestrador = { rc: pausar.rc, autor: pausar.j?.autor, arquivo: arquivo()?.autor };
  const perg = cli('sombra.mjs', ['perguntar', '--req', 'REQ-A-1', '--pergunta', 'qual o limite?']);
  const brief = join(repo, perg.j.brief);
  const guarda = (tool, input, papel) => { const r = rodar(repo, tool, input, papel === null ? {} : { ...PAPEL(papel), cwd: repo }); return { decisao: r.decisao ?? null, motivo: r.motivo, mudo: r.stdout === '' }; };
  const na = () => ({
    agentImplementador: guarda('Agent', { subagent_type: 'gabarito-mestre:gabarito-implementador', prompt: 'x' }, null),
    agentSombra: guarda('Agent', { subagent_type: 'gabarito-mestre:gabarito-sombra', prompt: perg.j.prompt }, null),
    sombraLe: [['Read', { file_path: brief }], ['Grep', { pattern: 'REQ', path: join(repo, 'docs') }], ['Glob', { pattern: '*.md', path: join(repo, 'docs') }]].map(([t, i]) => guarda(t, i, 'sombra')),
    implementadorLe: guarda('Read', { file_path: brief }, 'implementador'),
  });
  o.naPausaDoOrquestrador = na();
  o.proxima = cli('loop.mjs', ['proxima', '--vivos', '0', '--sessao', 'S1']).j?.acao;
  const estado = JSON.parse(spawnSync(process.execPath, [script('painel.mjs'), 'estado'], { cwd: repo, encoding: 'utf8', env }).stdout).estado;
  o.painelOrquestrador = { pausa: estado.pausa, pedeAoDono: estado.depende.some((i) => /pausado/.test(i.motivo)) };
  o.retomou = { rc: cli('pausa.mjs', ['retomar']).rc, arquivo: arquivo() };
  o.depoisDeRetomar = { agentImplementador: guarda('Agent', { subagent_type: 'gabarito-mestre:gabarito-implementador', prompt: 'x' }, null) };

  // o dono pausa digitando `/gabarito pausar` (hook de prompt humano, filho de uma sessão interativa)
  const amb = { dir: repo, env: { PATH: process.env.PATH } };
  const m = mundo(amb, 'gm32-t40p-');
  const D = m.pai('claude-d');
  try {
    const hook = async (verbo) => { const r = await D.rodar(script('pausa-dono.mjs'), [], m.env('SD'), repo, JSON.stringify({ session_id: 'SD', cwd: repo, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:gabarito', command_args: verbo, command_source: 'plugin' })); return { rc: r.rc, j: r.j }; };
    o.donoPausou = { hook: (await hook('pausar')).j?.decision ?? null, autor: arquivo()?.autor };
    const painelDono = JSON.parse(spawnSync(process.execPath, [script('painel.mjs'), 'estado'], { cwd: repo, encoding: 'utf8', env }).stdout).estado;
    o.painelDono = { pausa: painelDono.pausa, pedeAoDono: painelDono.depende.some((i) => /loop pausado/.test(i.motivo)) };
    o.cliNaoDesfaz = { retomar: cli('pausa.mjs', ['retomar']).j?.erro, pausar: cli('pausa.mjs', ['pausar', '--motivo', 'x']).j?.mensagem, arquivo: arquivo()?.autor };
    o.naPausaDoDono = na();
    o.donoRetomou = { hook: (await hook('retomar')).j?.decision ?? null, arquivo: arquivo() };
  } finally {
    await D.matar();
  }
  return o;
}

// ═══ 2. espera ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════

async function espera() {
  const amb = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]) });
  const m = mundo(amb, 'gm32-t40e-');
  const A = m.pai('claude-a');
  const cli = (args) => A.rodar(script('loop.mjs'), args, m.env('SA'), amb.dir);
  const stop = async () => { const r = await A.rodar(script('stop-loop.mjs'), [], m.env('SA'), amb.dir, JSON.stringify({ session_id: 'SA', cwd: amb.dir, background_tasks: [] })); return { rc: r.rc, decision: r.j?.decision, texto: `${r.j?.reason ?? ''}${r.j?.systemMessage ?? ''}` }; };
  const painel = async () => json((await A.rodar(script('painel.mjs'), ['estado', '--sessao', 'SA'], m.env('SA'), amb.dir)).out)?.estado?.esperas ?? [];
  const o = {};
  try {
    o.abrir = (await cli(['abrir', 'T1'])).rc;
    o.iniciar = (await cli(['iniciar', 'T1', 'implementador'])).rc;
    const retomar = await cli(['proxima', '--sessao', 'SA', '--vivos', '0']);
    o.antes = { acao: retomar.j?.acao, stop: await stop(), esperas: await painel() };
    const ate = new Date(Date.now() + 6000).toISOString();
    const declarou = await cli(['esperar', '--motivo', 'coordenacao', '--ref', 'T9', '--ate', ate, '--task', 'T1']);
    o.declarou = { rc: declarou.rc, evento: declarou.j?.evento?.tipo };
    const durante = await cli(['proxima', '--sessao', 'SA', '--vivos', '0']);
    o.durante = { acao: durante.j?.acao, stop: await stop(), esperas: await painel() };
    // a espera vence sozinha: ninguém a encerra
    await esperar(Math.max(0, Date.parse(ate) - Date.now()) + 600);
    const depois = await cli(['proxima', '--sessao', 'SA', '--vivos', '0']);
    o.depois = { acao: depois.j?.acao, stop: await stop(), esperas: await painel() };
    o.tipos = amb.eventos().map((e) => e.tipo);
  } finally {
    await A.matar();
  }
  return o;
}

// ═══ 3. mutar de um workflow ════════════════════════════════════════════════════════════════════════════════════════════════════

async function mutar() {
  const WORKFLOW = '.github/workflows/ci.yml';
  const amb = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt', 'src/t1-mut.json', WORKFLOW], mutacoes: 'src/t1-mut.json' }]) });
  comOrigin(amb, {});
  const o = {};
  const ok = (a) => { const r = amb.cli(a); if (r.rc !== 0) throw new Error(`${a.join(' ')}: ${r.out}${r.err}`); return r; };
  ok(['abrir', 'T1']);
  ok(['iniciar', 'T1', 'implementador']);
  const wt = amb.wt('T1');
  const teste = `grep -q 'on: push' ${WORKFLOW}`;
  amb.commitNaWt('T1', 'src/t1.txt', 'x\n');
  amb.commitNaWt('T1', WORKFLOW, 'name: ci\non: push\n');
  amb.commitNaWt('T1', 'src/t1-mut.json', `${JSON.stringify([{ nome: 'ci-sem-push', arquivo: WORKFLOW, de: 'on: push', para: 'on: nada', teste }], null, 2)}\n`);
  ok(['concluir', 'T1']);
  const antes = foto(wt);
  const guarda = (tool, input, papel, cwd = amb.dir) => { const r = rodar(amb.dir, tool, input, { ...PAPEL(papel), cwd }); return r.decisao ?? null; };
  o.guarda = {
    revisorEdita: guarda('Edit', { file_path: join(wt, WORKFLOW), old_string: 'on: push', new_string: 'on: nada' }, 'revisor'),
    revisorMuta: guarda('Bash', { command: 'node scripts/loop.mjs mutar T1 ci-sem-push' }, 'revisor'),
    implementadorMuta: guarda('Bash', { command: 'node scripts/loop.mjs mutar T1 ci-sem-push' }, 'implementador'),
  };
  const r = amb.cli(['mutar', 'T1', 'ci-sem-push']);
  o.mutar = { rc: r.rc, resultados: r.j?.resultados?.map((x) => [x.nome, x.resultado]), mortas: r.j?.mortas };
  o.worktreeIgual = JSON.stringify(foto(wt)) === JSON.stringify(antes);
  o.sobras = readdirSync(amb.tmpSistema).filter((n) => n.startsWith('gabarito-mutar-'));
  o.worktrees = spawnSync('git', ['-C', amb.dir, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }).stdout.split('\n').filter((l) => l.startsWith('worktree ')).length;
  return o;
}

// ═══ 4. os recursos da task no integrar ═══════════════════════════════════════════════════════════════════════════════════════

/** `integrar T1` roda a mutação que suja o banco falso e dorme; assim que o banco está sujo o processo todo morre (SIGKILL no grupo): a marca de sujo fica, sem ninguém para restaurar. */
async function matarNoMeioDaMutacao(amb, banco, estado, prazoMs = 60000) {
  const filho = spawn(process.execPath, [script('loop.mjs'), 'integrar', 'T1'], { cwd: amb.dir, env: { ...amb.env, GABARITO_ESTADO_DIR: estado }, detached: true, stdio: 'ignore' });
  const saiu = new Promise((resolve) => filho.on('exit', resolve));
  const limite = Date.now() + prazoMs;
  let sujo = false;
  while (Date.now() < limite && !sujo) {
    await esperar(150);
    sujo = existsSync(banco) && readFileSync(banco, 'utf8') === 'SUJO\n';
  }
  try { process.kill(-filho.pid, 'SIGKILL'); } catch { /* já saiu */ }
  await saiu;
  return sujo;
}

async function recursos() {
  const MUTS = 'src/muts.json';
  const base = realpathSync(novoTmp('gm32-t40r-'));
  const banco = join(base, 'banco.txt');
  const seed = join(base, 'seed.txt');
  const log = join(base, 'log.txt');
  const estado = join(base, 'estado');
  mkdirSync(join(estado, 'sujo'), { recursive: true, mode: 0o700 });
  writeFileSync(banco, 'LIMPO\n');
  writeFileSync(seed, 'LIMPO\n');
  writeFileSync(log, '');
  const config = { gates: { suites: ["echo '# pass 1'"] }, loop: { slots: 3 }, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
  const plano = planoDe([
    { id: 'T1', deps: [], arquivos: ['src/t1.txt', MUTS, 'src/a.txt'], mutacoes: MUTS },
    { id: 'T2', deps: [], arquivos: ['src/t2.txt'], recursos: ['banco'] },
    { id: 'T3', deps: [], arquivos: ['src/t3.txt'] },
  ]);
  const amb = ambiente({ config, plano });
  const teste = `if grep -q MUT src/a.txt; then echo SUJO > ${banco}; sleep 60; fi; grep -q ORIG src/a.txt`;
  const muts = [{ nome: 'banco-sujo', arquivo: 'src/a.txt', de: 'ORIG', para: 'MUT', teste, recurso: 'banco', restaurar: `echo restaurou >> ${log}; cp ${seed} ${banco}`, conferir: `grep -q LIMPO ${banco}` }];
  amb.aprovar('T1', 'src/t1.txt', [[MUTS, `${JSON.stringify(muts, null, 2)}\n`]]);
  amb.aprovar('T2');
  amb.aprovar('T3');
  const o = {};
  o.morreuSujo = await matarNoMeioDaMutacao(amb, banco, estado);
  const marca = join(estado, 'sujo', `${projetoDe(amb.dir).projeto}.banco.json`);
  o.depoisDaMorte = { banco: readFileSync(banco, 'utf8'), marca: existsSync(marca), restauros: readFileSync(log, 'utf8') };
  const integrar = (t) => { const r = amb.cli(['integrar', t], { extra: { GABARITO_ESTADO_DIR: estado } }); return { rc: r.rc, erro: r.j?.erro, integrada: r.j?.evento === true }; };
  // a task SEM `recursos` (nem suíte, nem mutação que cite o banco) não toca nele
  o.t3 = integrar('T3');
  o.depoisDaT3 = { banco: readFileSync(banco, 'utf8'), marca: existsSync(marca), restauros: readFileSync(log, 'utf8') };
  // a task COM `recursos: [banco]` o restaura antes de medir
  o.t2 = integrar('T2');
  o.depoisDaT2 = { banco: readFileSync(banco, 'utf8'), marca: existsSync(marca), restauros: readFileSync(log, 'utf8') };
  o.tipos = amb.eventos().filter((e) => e.tipo === 'task.integrada').map((e) => e.dados.task);
  return o;
}

// ═══ 5. dona ilegível ═══════════════════════════════════════════════════════════════════════════════════════════════════════════

async function donaIlegivel() {
  const amb = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]) });
  const m = mundo(amb, 'gm32-t40d-');
  const A = m.pai('claude-a'); // a sessão da dona (que não se lê)
  const D = m.pai('claude-d'); // a sessão interativa do dono
  const o = {};
  try {
    const comoA = (args, extra = {}) => A.rodar(script('loop.mjs'), args, m.env('SA', extra), amb.dir);
    const comoD = (args) => D.rodar(script('loop.mjs'), args, m.env('SD'), amb.dir);
    o.abrir = (await comoA(['abrir', 'T1'])).rc;
    // o `ps` que não se lê só durante o `iniciar`: a dona fica gravada sem o processo
    o.iniciar = (await comoA(['iniciar', 'T1', 'implementador'], { PATH_ANTES: PS_ILEGIVEL })).rc;
    o.dona = amb.eventos().find((e) => e.tipo === 'task.iniciada')?.dados.dono;
    const proxima = await comoD(['proxima', '--sessao', 'SD', '--vivos', '0']);
    o.antes = { acao: proxima.j?.acao, itens: (await comoD(['fila', 'listar'])).j?.itens.filter((i) => i.tipo === 'dona_ilegivel').map((i) => [i.responsavel, i.tasks, i.motivo ?? null]) };
    const assumir = await comoD(['assumir', 'T1']);
    o.assumir = { rc: assumir.rc, erro: assumir.j?.erro, eventos: amb.eventos().length };
    const hook = async (extra = {}) => { const r = await D.rodar(script('liberar-teto.mjs'), [], m.env('SD'), amb.dir, JSON.stringify({ session_id: 'SD', cwd: amb.dir, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:liberar', command_args: 'T1', command_source: 'plugin', ...extra })); return { rc: r.rc, decision: r.j?.decision ?? null, mensagem: `${r.j?.systemMessage ?? ''}${r.j?.reason ?? ''}` }; };
    const deSubagent = await hook({ agent_id: 'a1' });
    o.deSubagent = { decision: deSubagent.decision, eventosNovos: amb.eventos().length - o.assumir.eventos };
    const liberou = await hook();
    o.liberou = { decision: liberou.decision, mensagem: liberou.mensagem, reaberta: amb.eventos().filter((e) => e.tipo === 'task.reaberta').map((e) => [e.dados.task, e.dados.origem, e.sessao]) };
    const depois = await comoD(['proxima', '--sessao', 'SD', '--vivos', '0']);
    o.depois = { acao: depois.j?.acao?.tipo, itens: depois.j?.acao?.itens?.map((i) => [i.task, i.papel]), fila: (await comoD(['fila', 'listar'])).j?.itens.filter((i) => i.tipo === 'dona_ilegivel').length };
  } finally {
    await A.matar();
    await D.matar();
  }
  return o;
}

export async function caminhar() {
  // um caminho por vez: cada um sobe o próprio repositório e as próprias sessões, e só o 2º espera relógio
  return { pausa: await pausa(), espera: await espera(), mutar: await mutar(), recursos: await recursos(), dona: await donaIlegivel() };
}
