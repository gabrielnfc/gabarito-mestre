/**
 * GM-33 T22 (REQ-GRD-3, REQ-REG-5, REQ-REL-1): `prompt-dono.sh`, a fonte da marca do dono SEM o mod. Hook real (script) + guarda real (`dist/guarda.js`)
 * em repo git temporário; a marca nunca é injetada à mão: sai do prompt humano pelo hook.
 *
 *  prompt humano ⇒ pergunta sem motivo passa NAQUELE turno (mod desligado) ... prompt-dono-abre-o-turno ....... mutação T22m (hook não grava a sessão)
 *  fora do turno (outro prompt, outra sessão, sem prompt) nega ................ prompt-dono-so-na-sessao ........ T22m
 *  o texto do prompt NUNCA vai ao diário (só {sha256, chars}) ................ prompt-dono-nao-grava-o-texto ... T22n
 *  não bloqueia nem escreve em stdout; fail-open declarado .................... prompt-dono-nao-bloqueia ........ T22o
 *  prompt do mod (retomada) e sem loop não gravam ............................. prompt-dono-so-do-dono ........... T22p
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOOKS, PLUGIN, PATH_SEM_NODE, cleanEnv } from './_comum.mjs';
import { montar, rodar, eventosDe } from '../../gates/test/_adaptador-helpers.mjs';
import { append } from '../../gates/dist/diario.js';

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
const marcas = (repo) => eventos(repo).filter((e) => e.tipo === 'dono.mensagem');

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
