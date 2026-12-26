/**
 * GM-33 T22 (REQ-GRD-3, REQ-REG-5, REQ-REL-1): `prompt-dono.sh`, a fonte da marca do dono SEM o mod. Hook real (script) + guarda real (`dist/guarda.js`)
 * em repo git temporário; a marca nunca é injetada à mão: sai do prompt humano pelo hook.
 *
 *  prompt humano ⇒ pergunta sem motivo passa NAQUELE turno (mod desligado) ... prompt-dono-abre-o-turno ....... mutação T22m (hook não grava a sessão)
 *  fora do turno (outro prompt, outra sessão, sem prompt) nega ................ prompt-dono-so-na-sessao ........ T22m
 *  o texto do prompt NUNCA vai ao diário (só {sha256, chars}) ................ prompt-dono-nao-grava-o-texto ... T22n
 *  não bloqueia nem escreve em stdout; fail-open declarado .................... prompt-dono-nao-bloqueia ........ T22o
 *  prompt do mod (retomada) e sem loop não gravam ............................. prompt-dono-so-do-dono ........... T22p
 *  prompt do relógio (/loop, sentinela do wakeup) não é o dono ................ prompt-dono-relogio-nao-abre ..... T22s
 *  a marca é de tipo próprio e não abre a pendência de aprendizado `dono` ..... prompt-dono-marca-nao-abre-pendencia T22t
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOOKS, PLUGIN, PATH_SEM_NODE, cleanEnv } from './_comum.mjs';
import { montar, rodar, eventosDe } from '../../gates/test/_adaptador-helpers.mjs';
import { append } from '../../gates/dist/diario.js';
import { PREFIXO_RELOGIO, PREFIXOS_DO_MOD } from '../../gates/dist/pouso.js';
import { textoDoRelogio } from '../../mod/gabarito.mjs';

const SCRIPT = join(HOOKS, 'prompt-dono.sh');
const PLANO = { entrega: 'GM-10', spec: 'docs/spec.md', tasks: [{ id: 'T1', deps: [], arquivos: ['a.txt'], reqs: ['REQ-A-1'] }] };

function novo({ loop = true } = {}) {
  const repo = montar({ branch: 'feat/GM-10-x' });
  mkdirSync(join(repo, 'docs'), { recursive: true });
  writeFileSync(join(repo, 'docs', 'spec.md'), '# Spec\n\n**REQ-A-1 Limite.** x\n');
  if (loop) {
    mkdirSync(join(repo, '.harness', 'entregas', 'GM-10'), { recursive: true });
    writeFileSync(join(repo, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify(PLANO));
  }
  return repo;
}
/** O hook como o Claude Code o chama no `UserPromptSubmit`: JSON no stdin, `CLAUDE_PROJECT_DIR` e `CLAUDE_PLUGIN_ROOT` no ambiente. */
function prompt(repo, texto, sessao = 's1', { env = {}, extra = {} } = {}) {
  const entrada = { hook_event_name: 'UserPromptSubmit', session_id: sessao, cwd: repo, prompt: texto, ...extra };
  return spawnSync('bash', [SCRIPT], { input: JSON.stringify(entrada), encoding: 'utf8', cwd: repo, env: cleanEnv({ CLAUDE_PROJECT_DIR: repo, CLAUDE_PLUGIN_ROOT: PLUGIN, ...env }), timeout: 15000 });
}
const perguntar = (repo, sessao = 's1') => rodar(repo, 'AskUserQuestion', { questions: [{ question: 'Pode instalar?', header: 'Pode instalar?', options: [{ label: 'sim', description: 'sim' }, { label: 'não', description: 'não' }], multiSelect: false }] }, { session_id: sessao });
const eventos = (repo) => eventosDe(repo).flatMap((f) => f.texto.split('\n').filter(Boolean).map((l) => JSON.parse(l)));
/** O tipo próprio da marca do hook: não é `dono.mensagem`, que abre a pendência de aprendizado `dono` (REQ-APR-2) e troca pousar por aprender. */
const TIPO_MARCA = 'dono.prompt';
const marcas = (repo) => eventos(repo).filter((e) => e.tipo === TIPO_MARCA);

describe('prompt-dono.sh: a marca do dono sem o mod (T22)', () => {
  test('prompt-dono-abre-o-turno: com o mod desligado, o prompt humano abre a pergunta sem motivo (gabarito-instalar) naquele turno; fora dele nega', () => {
    const repo = novo();
    assert.equal(perguntar(repo).decisao, 'deny', 'sem prompt do dono: nega');
    const r = prompt(repo, 'instala o gabarito neste repo');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(perguntar(repo).decisao, undefined, 'turno aberto pelo prompt humano');
    // o turno acabou (o mod grava o `custo.medicao` do orquestrador a cada turno; aqui o diário o recebe como o mod o grava): nega
    const g = append(join(repo, '.harness', 'entregas', 'GM-10'), 's1', { ts: new Date(Date.now() + 1000).toISOString(), autor: 't@exemplo.com', sessao: 's1', agente: 'orquestrador', tipo: 'custo.medicao', dados: { input: 1, output: 1, cache_leitura: 0, cache_criacao: 0, modelo: 'm' } });
    assert.equal(g.ok, true);
    assert.equal(perguntar(repo).decisao, 'deny', 'fora do turno do prompt');
    prompt(repo, 'e agora outra coisa');
    assert.equal(perguntar(repo).decisao, undefined, 'novo prompt humano, novo turno');
  });

  test('prompt-dono-abre-o-turno: o trabalho do orquestrador gravado na sessão `loop` (CLI do loop, sombra.mjs) fecha a janela (T22 r1 MAJOR, sonda-1)', () => {
    const repo = novo();
    prompt(repo, 'continua');
    assert.equal(perguntar(repo).decisao, undefined, 'turno aberto');
    const dir = join(repo, '.harness', 'entregas', 'GM-10');
    const ts = (ms) => new Date(Date.now() + ms).toISOString();
    const h = 'b'.repeat(64);
    const ev = (tipo, dados, ms) => append(dir, 'loop', { ts: ts(ms), autor: 't@exemplo.com', sessao: 'loop', agente: 'orquestrador', tipo, dados });
    assert.equal(ev('task.iniciada', { task: 'T1' }, 1000).ok, true);
    assert.equal(perguntar(repo).decisao, 'deny', 'task.iniciada na sessão loop');
    const repo2 = novo();
    prompt(repo2, 'continua');
    const dir2 = join(repo2, '.harness', 'entregas', 'GM-10');
    const ev2 = (tipo, dados, ms) => append(dir2, 'loop', { ts: ts(ms), autor: 't@exemplo.com', sessao: 'loop', agente: 'orquestrador', tipo, dados });
    assert.equal(ev2('decisao.sombra', { pergunta_hash: h, req: 'REQ-A-1', resposta: 'r', arquivo: `sombra/${h}.md`, pergunta_enviesada: false, fontes: ['docs/spec.md:3'] }, 1000).ok, true);
    assert.equal(perguntar(repo2).decisao, 'deny', 'decisao.sombra na sessão loop');
  });

  test('prompt-dono-so-na-sessao: a marca leva a sessão de origem; outra sessão e a do mod não herdam a janela', () => {
    const repo = novo();
    prompt(repo, 'oi', 'sB');
    const [m] = marcas(repo);
    assert.equal(m.sessao, 'sB');
    assert.equal(m.agente, 'dono');
    assert.equal(perguntar(repo, 'sB').decisao, undefined);
    assert.equal(perguntar(repo, 'sA').decisao, 'deny', 'o dono falou na sB, não na sA');
    // um segundo prompt na sA abre a sA, e só ela
    prompt(repo, 'ola', 'sA');
    assert.equal(perguntar(repo, 'sA').decisao, undefined);
  });

  test('prompt-dono-nao-grava-o-texto: só {sha256, chars}; o texto do prompt nunca chega ao diário', () => {
    const repo = novo();
    const texto = 'senha-secreta-do-dono 12345 ação';
    prompt(repo, texto);
    const brutos = eventosDe(repo).map((f) => f.texto).join('\n');
    assert.ok(!brutos.includes('senha-secreta'), 'texto do prompt no diário');
    const [m] = marcas(repo);
    assert.deepEqual(m.dados, { sha256: createHash('sha256').update(texto, 'utf8').digest('hex'), chars: texto.length });
    assert.equal(eventos(repo).filter((e) => e.tipo === 'diario.recusa').length, 0);
  });

  test('prompt-dono-nao-bloqueia: sai 0 sem nada em stdout, inclusive com payload ruim, sem sessão, sem node e sem a guarda', () => {
    const repo = novo();
    for (const input of ['', 'não é json', '{}', JSON.stringify({ hook_event_name: 'UserPromptSubmit' }), JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'x', session_id: '../x' })]) {
      const r = spawnSync('bash', [SCRIPT], { input, encoding: 'utf8', cwd: repo, env: cleanEnv({ CLAUDE_PROJECT_DIR: repo, CLAUDE_PLUGIN_ROOT: PLUGIN }), timeout: 15000 });
      assert.equal(r.status, 0, input);
      assert.equal(r.stdout, '', input);
    }
    assert.deepEqual(marcas(repo), []);
    const semNode = prompt(repo, 'oi', 's1', { env: { PATH: PATH_SEM_NODE } });
    assert.equal(semNode.status, 0);
    assert.equal(semNode.stdout, '');
    assert.match(semNode.stderr, /fail-open declarado/);
    const semGuarda = prompt(repo, 'oi', 's1', { env: { CLAUDE_PLUGIN_ROOT: join(repo, 'nao-existe') } });
    assert.equal(semGuarda.status, 0);
    assert.equal(semGuarda.stdout, '');
    assert.match(semGuarda.stderr, /fail-open declarado/);
    // diário doente: aviso em stderr, prompt segue
    writeFileSync(join(repo, '.harness', 'entregas', 'GM-10', 'events.quebrado.jsonl'), 'isto não é json\n');
    const doente = prompt(repo, 'oi');
    assert.equal(doente.status, 0);
    assert.equal(doente.stdout, '');
  });

  test('prompt-dono-relogio-nao-abre: o prompt do /loop (com e sem barra) e a sentinela do wakeup não gravam marca nem abrem a pergunta sem motivo; o humano com a palavra loop no meio grava', () => {
    const repo = novo();
    for (const texto of ['/loop siga o loop da entrega com a skill gabarito-loop', '/loop 5m confira o CI', '  /loop', 'loop siga a entrega', '<<autonomous-loop-dynamic>>']) {
      const r = prompt(repo, texto);
      assert.equal(r.status, 0, texto);
      assert.deepEqual(marcas(repo), [], texto);
      assert.equal(perguntar(repo).decisao, 'deny', texto);
    }
    for (const texto of ['siga o loop da entrega com a skill gabarito-loop', '/looping não é comando', 'o loop travou']) prompt(repo, texto);
    assert.equal(marcas(repo).length, 3, 'o humano com a palavra no meio, ou comando de outro nome, é o dono');
    assert.equal(perguntar(repo).decisao, undefined);
  });

  test('prompt-dono-relogio-do-mod-nao-abre: o texto que textoDoRelogio real devolve, pelo prompt-dono.sh real, não grava dono.prompt, e a AskUserQuestion sem motivo é negada pela guarda real', () => {
    const repo = novo();
    const texto = textoDoRelogio(['GM-10 T1: pronta para despachar', 'GM-10 T2: revisão pendente']);
    assert.equal(typeof texto, 'string');
    assert.ok(texto.startsWith(PREFIXO_RELOGIO), 'o mod monta o texto com a constante do núcleo');
    const r = prompt(repo, texto);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(marcas(repo), [], 'o turno do relógio não é o dono');
    assert.equal(perguntar(repo).decisao, 'deny', 'sem a marca, a pergunta sem motivo é negada');
  });

  test('prompt-dono-relogio-do-mod-fecha-nada: prompt humano, depois o turno do relógio: segue 1 marca só, a do humano', () => {
    const repo = novo();
    const humano = 'instala o gabarito neste repo';
    prompt(repo, humano);
    assert.equal(marcas(repo).length, 1);
    prompt(repo, textoDoRelogio(['GM-10 T1: pronta para despachar']));
    const m = marcas(repo);
    assert.equal(m.length, 1, 'o relógio não grava marca nova');
    assert.equal(m[0].dados.sha256, createHash('sha256').update(humano, 'utf8').digest('hex'), 'a marca é a do humano');
    assert.equal(perguntar(repo).decisao, undefined, 'o turno do humano segue aberto');
  });

  test('prompt-dono-relogio-do-mod-citado-grava: o humano que cita o prefixo fora do começo grava a marca; só o começo exato o recusa', () => {
    const repo = novo();
    const citacoes = [`o turno ${PREFIXO_RELOGIO} apareceu de novo`, `vi "${PREFIXO_RELOGIO}" no painel`, ` x\n${PREFIXO_RELOGIO}`, PREFIXO_RELOGIO.slice(0, -1), `${PREFIXO_RELOGIO.slice(0, -1)} travou`];
    for (const texto of citacoes) prompt(repo, texto);
    assert.equal(marcas(repo).length, citacoes.length, 'cada citação é o dono');
    assert.equal(perguntar(repo).decisao, undefined);
    const outro = novo();
    for (const texto of [PREFIXO_RELOGIO, `${PREFIXO_RELOGIO}\n- a`, `${PREFIXO_RELOGIO} qualquer coisa`]) prompt(outro, texto);
    assert.deepEqual(marcas(outro), [], 'o começo exato é do mod');
  });

  test('prefixo-num-lugar-so: o literal do prefixo do relógio aparece em 1 linha de src, scripts, hooks e mod (fora de dist e de testes), em pouso.ts; a lista do mod o traz', () => {
    assert.ok(PREFIXOS_DO_MOD.includes(PREFIXO_RELOGIO));
    assert.equal(PREFIXOS_DO_MOD.length, 4, 'CABECALHO, PROMPT_RETOMADA, PROMPT_RECUPERACAO e o do relógio');
    const achados = [];
    const varre = (dir) => {
      for (const d of readdirSync(dir, { withFileTypes: true })) {
        if (d.name === 'dist' || d.name === 'test' || d.name === 'node_modules') continue;
        const caminho = join(dir, d.name);
        if (d.isDirectory()) varre(caminho);
        else if (d.isFile()) readFileSync(caminho, 'utf8').split('\n').forEach((l, i) => { if (l.includes(PREFIXO_RELOGIO)) achados.push(`${caminho.slice(PLUGIN.length + 1)}:${i + 1}`); });
      }
    };
    for (const sub of ['gates/src', 'gates/scripts', 'scripts', 'hooks', 'mod']) varre(join(PLUGIN, sub));
    assert.equal(achados.length, 1, achados.join(', '));
    assert.ok(achados[0].startsWith('gates/src/pouso.ts:'), achados[0]);
  });

  test('prompt-dono-marca-nao-abre-pendencia: depois do prompt humano o `proxima` real não devolve aprender por causa da marca; a mensagem do mod (dono.mensagem) segue abrindo (REQ-APR-2)', () => {
    const repo = novo();
    const proxima = () => JSON.parse(spawnSync(process.execPath, [join(PLUGIN, 'gates', 'scripts', 'loop.mjs'), 'proxima', '--vivos', '0'], { cwd: repo, encoding: 'utf8', env: cleanEnv({ CLAUDE_PROJECT_DIR: repo, CLAUDE_PLUGIN_ROOT: PLUGIN }) }).stdout).acao;
    // T1 integrada e o aprendizado do fechamento fechado: a ação é `concluir`, e uma pendência `dono` aberta a trocaria por `aprender` (loop.ts, regra 8)
    const dirE = join(repo, '.harness', 'entregas', 'GM-10');
    const sem = (tipo, dados, n) => { const r = append(dirE, 'loop', { ts: `2026-12-24T09:0${n}:00.000Z`, autor: 't@exemplo.com', sessao: 'loop', agente: 'orquestrador', tipo, dados }); assert.equal(r.ok, true, JSON.stringify(r)); };
    sem('task.iniciada', { task: 'T1', papel: 'implementador' }, 0);
    sem('task.concluida', { task: 'T1', sha: 'a'.repeat(40) }, 1);
    sem('review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }, 2);
    sem('task.integrada', { task: 'T1' }, 3);
    sem('aprendizado.nada', { gatilho: { sessao: 'loop', seq: 4 }, motivo: 'nada a aprender neste fechamento' }, 4);
    assert.equal(proxima().tipo, 'concluir', 'controle: sem marca');
    prompt(repo, 'instala o gabarito neste repo');
    assert.equal(marcas(repo).length, 1, 'a marca foi gravada');
    assert.equal(eventos(repo).filter((e) => e.tipo === 'dono.mensagem').length, 0, 'e não é dono.mensagem');
    assert.equal(proxima().tipo, 'concluir', 'a marca do hook não abre a pendência de aprendizado');
    const g = append(join(repo, '.harness', 'entregas', 'GM-10'), 'dono', { ts: new Date(Date.now() + 2000).toISOString(), autor: 't@exemplo.com', sessao: 'dono', agente: 'dono', tipo: 'dono.mensagem', dados: { sha256: 'a'.repeat(64), chars: 5 } });
    assert.equal(g.ok, true);
    assert.equal(proxima().tipo, 'aprender', 'a mensagem do mod abre a pendência `dono`');
  });

  test('prompt-dono-marca-nao-e-progresso: a marca do hook não é trabalho do loop: depois de `loop.parar` o diário segue parado (jaParou) e a contagem de progresso não muda', async () => {
    const { jaParou, marcaDeProgresso } = await import('../../gates/dist/pouso.js');
    const repo = novo();
    const dirE = join(repo, '.harness', 'entregas', 'GM-10');
    const g = append(dirE, 'loop', { ts: '2026-12-24T09:00:00.000Z', autor: 't@exemplo.com', sessao: 'loop', agente: 'orquestrador', tipo: 'loop.parar', dados: { motivo: 'pausa_dono' } });
    assert.equal(g.ok, true, JSON.stringify(g));
    const antes = eventos(repo);
    assert.equal(jaParou(antes), true, 'controle');
    prompt(repo, 'oi');
    const depois = eventos(repo);
    assert.equal(marcas(repo).length, 1);
    assert.equal(jaParou(depois), true, 'a marca do hook desfez a parada');
    assert.equal(marcaDeProgresso(depois), marcaDeProgresso(antes), 'a marca do hook contou como progresso');
  });

  test('prompt-dono-so-do-dono: prompt do mod, vazio, sem loop e sem onboarding não gravam marca', () => {
    const repo = novo();
    prompt(repo, 'Retomada pelo dono (/gabarito retomar). Continue o loop da entrega com a skill gabarito-loop: consulte a próxima ação e siga-a.');
    prompt(repo, 'Pouso automático: o contexto foi limpo. Retome o loop do plano com a skill gabarito-loop (consulte a próxima ação); estado abaixo.\n...');
    prompt(repo, '   ');
    prompt(repo, 'oi', 'dono'); // a sessão `dono` é a do mod: o hook não grava nela
    assert.deepEqual(marcas(repo), []);
    assert.equal(perguntar(repo).decisao, 'deny');
    const semLoop = novo({ loop: false });
    prompt(semLoop, 'oi');
    assert.deepEqual(eventos(semLoop), []);
    const semOnboarding = montar({ origem: null, branch: 'feat/GM-10-x' });
    prompt(semOnboarding, 'oi');
    assert.deepEqual(eventos(semOnboarding), []);
  });
});
