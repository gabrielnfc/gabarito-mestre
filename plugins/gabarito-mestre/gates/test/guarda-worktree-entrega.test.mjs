/**
 * GM-37 T3 (REQ-PAR-1): a guarda reconhece a worktree por entrega, `.harness/worktrees/<entrega>/<task>`, ao lado da antiga `.harness/worktrees/<task>`.
 * Pelo `dist/guarda.js` real, em repositórios temporários com `git worktree add`. Tabela de cenas: plano da GM-37, seção "Cenas da T3".
 * A worktree se acha pelo ponteiro `gitdir` do registro do git, nunca pelo nome da pasta (a 2ª `T1` vira `T11` em `.git/worktrees`, M5).
 * Duas travas: pasta de entrega (sem registro) nunca vale como worktree antiga; `mutacoes` e `recibo --de` só passam quando a entrega do caminho é a do comando.
 * MUTAÇÕES PRESCRITAS: test/mutacoes/gm37-t3.json (T3a a T3f).
 */

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { montar, rodarBruto, sessaoNova } from './_adaptador-helpers.mjs';
import { raizesDeAnel } from '../dist/guarda.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const LOOP = join(AQUI, '..', 'scripts', 'loop.mjs');
const IMPL = { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-implementador' };
const REV = { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-revisor' };

const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

let R; // checkout principal
let SEC; // checkout secundário (outra entrega)
let WTS; // R/.harness/worktrees
const wt = (...p) => join(WTS, ...p);

/** Worktree registrada no git na pasta `dir` (o git cria as pastas de cima), em `ramo`; com `.tmp-gabarito/` para o recibo. */
function registrar(dir, ramo) {
  git(R, 'worktree', 'add', '-q', '-b', ramo, dir);
  mkdirSync(join(dir, '.tmp-gabarito'), { recursive: true });
}

before(() => {
  R = montar({ remoto: false });
  WTS = join(R, '.harness', 'worktrees');
  mkdirSync(WTS, { recursive: true });
  // duas entregas com a mesma task: no registro do git são `T1` e `T11`
  registrar(wt('A-1', 'T1'), 'wt/A-1-T1');
  registrar(wt('B-2', 'T1'), 'wt/B-2-T1');
  registrar(wt('GM-1', 'T1'), 'wt/GM-1-T1');
  registrar(wt('GM-2', 'T1'), 'wt/GM-2-T1');
  // pasta de entrega com worktree registrada dentro, sem a pasta ser worktree
  registrar(wt('GM-5', 'T1'), 'wt/GM-5-T1');
  // worktree antiga de uma task `T7`, e de uma task com id de entrega (`GM-9`)
  registrar(wt('T7'), 'wt/X-1-T7');
  registrar(wt('GM-9'), 'wt/X-1-GM-9');
  // worktree no caminho novo, mas com o ramo de outra entrega
  registrar(wt('GM-6', 'T1'), 'wt/GM-7-T1');
  // pastas no disco sem registro no git
  mkdirSync(wt('A-3', 'T1'), { recursive: true });
  mkdirSync(wt('A-9'), { recursive: true });
  // checkout secundário: outra entrega, a sessão nasce nele
  SEC = join(realpathSync(dirname(R)), `sec-${sessaoNova()}`);
  git(R, 'worktree', 'add', '-q', '-b', 'enabler/GM-8-sec', SEC);
});

function hook(raizSessao, cwd, tool_name, tool_input, papel = IMPL) {
  const entrada = { tool_name, tool_input, permission_mode: 'default', session_id: sessaoNova(), cwd, hook_event_name: 'PreToolUse', ...papel };
  const r = rodarBruto(JSON.stringify(entrada), { repo: raizSessao, cwd: raizSessao });
  assert.equal(r.status, 0, r.stderr);
  return r;
}
const escreve = (raiz, cwd, alvo, papel) => hook(raiz, cwd, 'Write', { file_path: alvo, content: 'x' }, papel).decisao;
const loopMut = (raiz, cwd, resto, papel = IMPL) => hook(raiz, cwd, 'Bash', { command: `node ${LOOP} mutacoes ${resto}` }, papel).decisao;
const loopRecibo = (raiz, cwd, caminho, papel = IMPL) => hook(raiz, cwd, 'Bash', { command: `node ${LOOP} recibo --de ${caminho}` }, papel).decisao;
const negado = (d) => d === 'deny';

describe('worktree por entrega na guarda (dist/guarda.js real)', () => {
  test('isencao-um-nivel-a-mais: com A-1/T1 e B-2/T1 registradas, as duas saem em isentas; a pasta A-1 sozinha não sai; o Write do implementador passa nas duas', () => {
    const { isentas } = raizesDeAnel([R], R);
    assert.ok(isentas.includes(wt('A-1', 'T1')), isentas.join('\n'));
    assert.ok(isentas.includes(wt('B-2', 'T1')), isentas.join('\n'));
    assert.ok(!isentas.includes(wt('A-1')), 'a pasta de entrega não é worktree');
    for (const e of ['A-1', 'B-2']) {
      assert.ok(!negado(escreve(R, wt(e, 'T1'), join(wt(e, 'T1'), 'src', 'a.txt'))), `${e}: Write do implementador`);
      assert.ok(negado(escreve(R, wt(e, 'T1'), join(wt(e, 'T1'), '.harness', 'x'))), `${e}: .harness da worktree segue barrado`);
      assert.ok(negado(escreve(R, wt(e, 'T1'), join(wt(e), 'plano.json'))), `${e}: a pasta da entrega segue no anel do principal`);
    }
  });

  test('cena-2-pasta-de-entrega-sozinha: A-9 sem worktree dentro não é isenta', () => {
    assert.ok(!raizesDeAnel([R], R).isentas.includes(wt('A-9')));
    assert.ok(negado(escreve(R, wt('A-9'), join(wt('A-9'), 'x'))));
  });

  test('cena-3-sem-registro-nao-e-isenta: A-3/T1 existe no disco sem registro no git', () => {
    assert.ok(!raizesDeAnel([R], R).isentas.includes(wt('A-3', 'T1')));
    assert.ok(negado(escreve(R, wt('A-3', 'T1'), join(wt('A-3', 'T1'), 'x'))));
    assert.ok(negado(loopMut(R, wt('A-3', 'T1'), 'T1')));
  });

  test('cena-4-antiga-registrada: a worktree antiga T7 segue isenta e aceita mutacoes e recibo', () => {
    assert.ok(raizesDeAnel([R], R).isentas.includes(wt('T7')));
    assert.ok(!negado(escreve(R, wt('T7'), join(wt('T7'), 'x'))));
    assert.ok(!negado(loopMut(R, wt('T7'), 'T7')));
    assert.ok(!negado(loopRecibo(R, wt('T7'), '.tmp-gabarito/recibo-implementador-r1.json')));
    assert.ok(negado(loopMut(R, wt('T7'), 'T8')), 'task de outra worktree');
  });

  test('pasta-de-entrega-sem-registro-nao-vale-como-worktree: GM-5 não é registrada, mutacoes GM-5 de dentro de GM-5/T1 e o recibo de GM-5 são negados', () => {
    assert.ok(negado(loopMut(R, wt('GM-5', 'T1'), 'GM-5')), 'task de nome igual ao da entrega, cwd na worktree de dentro');
    assert.ok(negado(loopMut(R, wt('GM-5'), 'GM-5')), 'cwd na pasta da entrega');
    assert.ok(!negado(loopMut(R, wt('GM-5', 'T1'), 'T1')), 'a worktree de dentro, pela forma nova');
    assert.ok(negado(loopRecibo(R, wt('GM-5'), '.tmp-gabarito/r.json')), 'recibo a partir da pasta da entrega');
  });

  test('antiga-com-nome-de-entrega: worktree antiga registrada de uma task de id GM-9 segue isenta e aceita mutacoes, como hoje', () => {
    assert.ok(raizesDeAnel([R], R).isentas.includes(wt('GM-9')));
    assert.ok(!negado(escreve(R, wt('GM-9'), join(wt('GM-9'), 'x'))));
    assert.ok(!negado(loopMut(R, wt('GM-9'), 'GM-9')));
    assert.ok(!negado(loopRecibo(R, wt('GM-9'), '.tmp-gabarito/recibo-implementador-r1.json')));
    assert.ok(negado(loopMut(R, wt('GM-9'), 'T1')), 'outra task');
  });

  test('entrega-do-caminho-e-a-do-comando: mutacoes T1 --entrega GM-1 passa em GM-1/T1 e nega em GM-2/T1; sem a flag vale a entrega da branch', () => {
    assert.ok(!negado(loopMut(R, wt('GM-1', 'T1'), 'T1 --entrega GM-1')));
    assert.ok(negado(loopMut(R, wt('GM-2', 'T1'), 'T1 --entrega GM-1')), 'cena 6: o caminho é GM-2');
    assert.ok(negado(loopMut(R, wt('GM-1', 'T1'), 'T1 --entrega GM-2')), 'o caminho é GM-1');
    assert.ok(!negado(loopMut(R, wt('GM-1', 'T1'), 'T1 --entrega=GM-1')));
    assert.ok(negado(loopMut(R, wt('GM-1', 'T1'), 'T1 --entrega=GM-2')));
    assert.ok(!negado(loopMut(R, wt('GM-1', 'T1'), 'T1')), 'sem flag: a branch wt/GM-1-T1 é de GM-1');
    assert.ok(!negado(loopMut(R, wt('GM-2', 'T1'), 'T1')), 'sem flag: a branch wt/GM-2-T1 é de GM-2');
    assert.ok(negado(loopMut(R, wt('GM-6', 'T1'), 'T1')), 'sem flag: a branch é de GM-7 e o caminho de GM-6');
    assert.ok(negado(loopMut(R, wt('GM-1', 'T1'), 'T1 --entrega GM-1 --entrega GM-2')), 'flag repetida');
    assert.ok(negado(loopMut(R, wt('GM-1', 'T1'), 'T1 --entrega')), 'flag sem valor');
  });

  /** Rebase em conflito de verdade na worktree `dir` (ramo `ramo`): deixa o rebase parado, HEAD solto. `apply`: backend `rebase-apply`. */
  function rebaseEmConflito(dir, ramo, apply) {
    const c = (...a) => git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a);
    const alvo = `base-${sessaoNova()}`;
    writeFileSync(join(dir, 'conflito.txt'), 'um\n');
    c('add', 'conflito.txt');
    c('commit', '-q', '-m', 'um');
    c('branch', alvo, `${ramo}~1`);
    c('checkout', '-q', alvo);
    writeFileSync(join(dir, 'conflito.txt'), 'dois\n');
    c('add', 'conflito.txt');
    c('commit', '-q', '-m', 'dois');
    c('checkout', '-q', ramo);
    assert.throws(() => c('rebase', ...(apply ? ['--apply'] : []), alvo), /conflict|CONFLICT|Could not apply/i);
    return () => c('rebase', '--abort');
  }

  test('ramo-nao-conta-na-isencao: o neto registrado é isento com qualquer branch e com HEAD solto', () => {
    assert.ok(raizesDeAnel([R], R).isentas.includes(wt('GM-6', 'T1')), 'branch wt/GM-7-T1 em GM-6/T1');
    assert.ok(!negado(escreve(R, wt('GM-6', 'T1'), join(wt('GM-6', 'T1'), 'x'))));
    registrar(wt('GM-4', 'T1'), 'wt/GM-4-T1');
    git(wt('GM-4', 'T1'), 'checkout', '-q', '-b', 'qualquer-outra');
    assert.ok(raizesDeAnel([R], R).isentas.includes(wt('GM-4', 'T1')), 'outra branch');
    assert.ok(!negado(escreve(R, wt('GM-4', 'T1'), join(wt('GM-4', 'T1'), 'x'))));
    git(wt('GM-4', 'T1'), 'checkout', '-q', '--detach');
    assert.ok(raizesDeAnel([R], R).isentas.includes(wt('GM-4', 'T1')), 'HEAD solto');
    assert.ok(!negado(escreve(R, wt('GM-4', 'T1'), join(wt('GM-4', 'T1'), 'x'))));
    registrar(wt('GM-4', 'T2'), 'wt/GM-4-T1x');
    assert.ok(raizesDeAnel([R], R).isentas.includes(wt('GM-4', 'T2')), 'a task do ramo é outra e isenta');
  });

  test('rebase-em-conflito: quem corrige o conflito escreve, edita e grava o recibo em GM-1/T1, nas 2 formas do rebase', () => {
    for (const apply of [false, true]) {
      const e = apply ? 'GM-12' : 'GM-11';
      registrar(wt(e, 'T1'), `wt/${e}-T1`);
      const abortar = rebaseEmConflito(wt(e, 'T1'), `wt/${e}-T1`, apply);
      const gitdir = readFileSync(join(wt(e, 'T1'), '.git'), 'utf8').replace(/^gitdir:\s*/, '').trim();
      assert.ok(readdirSync(gitdir).includes(apply ? 'rebase-apply' : 'rebase-merge'), `rebase ${apply ? 'apply' : 'merge'} parado`);
      const alvo = join(wt(e, 'T1'), 'conflito.txt');
      assert.ok(!negado(escreve(R, wt(e, 'T1'), alvo)), `${e}: Write`);
      assert.ok(!negado(hook(R, wt(e, 'T1'), 'Edit', { file_path: alvo, old_string: 'a', new_string: 'b' }).decisao), `${e}: Edit`);
      assert.ok(!negado(escreve(R, wt(e, 'T1'), join(wt(e, 'T1'), '.tmp-gabarito', 'relatorio-implementador-r1.md'))), `${e}: relatório`);
      assert.ok(!negado(loopRecibo(R, wt(e, 'T1'), '.tmp-gabarito/recibo-implementador-r1.json')), `${e}: recibo --de`);
      assert.ok(!negado(loopMut(R, wt(e, 'T1'), `T1 --entrega ${e}`)), `${e}: mutacoes com a flag`);
      assert.ok(!negado(loopMut(R, wt(e, 'T1'), 'T1')), `${e}: mutacoes sem a flag, pelo head-name do rebase`);
      assert.ok(negado(loopMut(R, wt(e, 'T1'), 'T1 --entrega GM-1')), `${e}: flag de outra entrega`);
      abortar();
    }
  });

  test('rebase-de-outro-ramo-e-head-solto-comum: o Write passa e o recibo e o mutacoes sem flag negam', () => {
    registrar(wt('GM-13', 'T1'), 'wt/GM-14-T1'); // ramo de outra entrega, rebase parado nele
    const abortar = rebaseEmConflito(wt('GM-13', 'T1'), 'wt/GM-14-T1', false);
    assert.ok(!negado(escreve(R, wt('GM-13', 'T1'), join(wt('GM-13', 'T1'), 'conflito.txt'))));
    assert.ok(negado(loopRecibo(R, wt('GM-13', 'T1'), '.tmp-gabarito/r.json')), 'rebase de ramo de outra entrega');
    assert.ok(negado(loopMut(R, wt('GM-13', 'T1'), 'T1')));
    abortar();
    registrar(wt('GM-15', 'T1'), 'wt/GM-15-T1');
    git(wt('GM-15', 'T1'), 'checkout', '-q', '-b', 'outra-branch');
    assert.ok(!negado(escreve(R, wt('GM-15', 'T1'), join(wt('GM-15', 'T1'), 'x'))), 'outra branch: Write');
    assert.ok(negado(loopRecibo(R, wt('GM-15', 'T1'), '.tmp-gabarito/r.json')), 'outra branch: recibo');
    git(wt('GM-15', 'T1'), 'checkout', '-q', '--detach');
    assert.ok(!negado(escreve(R, wt('GM-15', 'T1'), join(wt('GM-15', 'T1'), 'x'))), 'HEAD solto: Write');
    assert.ok(negado(loopRecibo(R, wt('GM-15', 'T1'), '.tmp-gabarito/r.json')), 'HEAD solto: recibo');
    assert.ok(negado(loopMut(R, wt('GM-15', 'T1'), 'T1')), 'HEAD solto: mutacoes sem flag');
    assert.ok(!negado(loopMut(R, wt('GM-15', 'T1'), 'T1 --entrega GM-15')), 'HEAD solto: mutacoes com a flag da entrega do caminho');
  });

  test('nome-da-entrega-e-da-task-tem-a-forma-do-cli: entrega minúscula ou sem número, e task com ponto ou com 33 caracteres, não são isentas', () => {
    const longa = `T${'x'.repeat(32)}`;
    const t32 = `T${'x'.repeat(31)}`;
    for (const [e, t] of [['xy-4', 'T1'], ['XY4', 'T1'], ['XY-', 'T1'], ['XY-4a', 'T1'], ['GM-4', 'a.b'], ['GM-4', longa]]) {
      registrar(wt(e, t), `forma-${sessaoNova()}`);
      assert.ok(raizesDeAnel([R], R).todas.includes(wt(e, t)), `${e}/${t} registrada`);
      assert.ok(!raizesDeAnel([R], R).isentas.includes(wt(e, t)), `${e}/${t}`);
      assert.ok(negado(escreve(R, wt(e, t), join(wt(e, t), 'x'))), `${e}/${t}: Write`);
    }
    registrar(wt('GM-4', t32), `forma-${sessaoNova()}`);
    assert.ok(raizesDeAnel([R], R).isentas.includes(wt('GM-4', t32)), 'task de 32 caracteres cabe');
  });

  test('mutacoes-no-caminho-novo-so-da-propria-task: T2 de dentro de GM-1/T1, o checkout principal e o papel do revisor são negados', () => {
    assert.ok(negado(loopMut(R, wt('GM-1', 'T1'), 'T2')));
    assert.ok(negado(loopMut(R, R, 'T1 --entrega GM-1')));
    assert.ok(negado(loopMut(R, wt('GM-1'), 'T1 --entrega GM-1')), 'cwd na pasta da entrega, fora da worktree');
    assert.ok(negado(loopMut(R, wt('GM-1', 'T1'), 'T1 --entrega GM-1', REV)), 'mutacoes é do implementador');
  });

  test('recibo-de-dentro-da-worktree-da-entrega: passa só com o caminho sob GM-1/T1; sob GM-2/T1 e por link que sai da raiz, nega', () => {
    const rel = '.tmp-gabarito/recibo-implementador-r1.json';
    for (const papel of [IMPL, REV]) {
      assert.ok(!negado(loopRecibo(R, wt('GM-1', 'T1'), rel, papel)), 'caminho relativo');
      assert.ok(!negado(loopRecibo(R, wt('GM-1', 'T1'), join(wt('GM-1', 'T1'), rel), papel)), 'caminho absoluto');
    }
    assert.ok(negado(loopRecibo(R, wt('GM-1', 'T1'), join(wt('GM-2', 'T1'), rel))), 'caminho da outra entrega');
    assert.ok(negado(loopRecibo(R, wt('GM-1', 'T1'), '../../GM-2/T1/.tmp-gabarito/r.json')), 'por ..');
    assert.ok(negado(loopRecibo(R, wt('GM-1', 'T1'), join(wt('GM-1'), 'x.json'))), 'na pasta da entrega, fora da worktree');
    const fora = join(realpathSync(dirname(R)), `fora-${sessaoNova()}`);
    mkdirSync(fora, { recursive: true });
    symlinkSync(fora, join(wt('GM-1', 'T1'), '.tmp-gabarito', 'link'));
    assert.ok(negado(loopRecibo(R, wt('GM-1', 'T1'), '.tmp-gabarito/link/r.json')), 'link que sai da raiz');
    assert.ok(negado(loopRecibo(R, wt('GM-6', 'T1'), rel)), 'a branch é de outra entrega');
    assert.ok(negado(loopRecibo(R, wt('GM-1', 'T1'), `${rel} --mensagem`)), 'forma única');
  });

  test('caminho-que-engana: link da pasta da entrega para fora, caixa trocada, id de task com forma de entrega e .. no cwd são negados', () => {
    const fora = join(realpathSync(dirname(R)), `fora2-${sessaoNova()}`);
    mkdirSync(fora, { recursive: true });
    symlinkSync(fora, wt('L-1'));
    assert.ok(!raizesDeAnel([R], R).isentas.some((i) => i.startsWith(wt('L-1'))), 'link como entrega');
    assert.ok(negado(escreve(R, wt('L-1', 'T1'), join(wt('L-1', 'T1'), 'x'))));
    assert.ok(negado(loopMut(R, wt('L-1', 'T1'), 'T1 --entrega L-1')));
    // caixa trocada: o registro tem `GM-1`, o cwd não
    assert.ok(negado(loopMut(R, join(WTS, 'gm-1', 'T1'), 'T1 --entrega gm-1')), 'cwd com caixa trocada');
    assert.ok(negado(loopMut(R, join(WTS, 'gm-1', 'T1'), 'gm-1')), 'caixa trocada não vira a pasta comum de hoje');
    assert.ok(negado(loopMut(R, join(WTS, 't7'), 't7')), 'worktree antiga em outra caixa');
    assert.ok(negado(loopRecibo(R, join(WTS, 'gm-1', 'T1'), '.tmp-gabarito/r.json')), 'recibo com caixa trocada');
    assert.ok(negado(escreve(R, wt('GM-1', 'T1'), join(R, '.HARNESS', 'WORKTREES', 'GM-1', 'T1', 'x'))));
    // `..` e `.` entre as pastas
    assert.ok(negado(loopMut(R, join(wt('GM-2', 'T1'), '..', '..', 'GM-1', 'T1', '..'), 'T1 --entrega GM-1')), 'sobe e sai da worktree');
    assert.ok(!negado(loopMut(R, join(wt('GM-1', 'T1'), 'src', '..'), 'T1 --entrega GM-1')), '.. que volta para dentro');
  });

  test('cwd-fora-das-worktrees: o nome da task no fim de um cwd comprido, fora de .harness/worktrees, não faz dele a worktree', () => {
    // o nome que a guarda leria se cortasse o cwd pelo tamanho do prefixo `<raiz>/.harness/worktrees/`
    const pad = `${'a'.repeat(WTS.length - R.length)}T7`;
    const fora = join(R, pad);
    mkdirSync(fora, { recursive: true });
    assert.ok(negado(loopRecibo(R, fora, join(wt('T7'), '.tmp-gabarito', 'recibo-implementador-r1.json'))));
    assert.ok(negado(loopMut(R, fora, 'T7')));
    const entrega = join(R, `${'b'.repeat(WTS.length - R.length)}GM-1`, 'T1');
    mkdirSync(entrega, { recursive: true });
    assert.ok(negado(loopMut(R, entrega, 'T1 --entrega GM-1')));
  });

  test('sessao-por-link-do-principal: CLAUDE_PROJECT_DIR por um link para o checkout principal acha a mesma worktree', () => {
    const link = join(realpathSync(dirname(R)), `ln-${sessaoNova()}`);
    symlinkSync(R, link);
    assert.ok(!negado(loopMut(link, wt('GM-1', 'T1'), 'T1 --entrega GM-1')));
    assert.ok(!negado(loopMut(link, wt('T7'), 'T7')));
    assert.ok(!negado(loopRecibo(link, wt('GM-1', 'T1'), '.tmp-gabarito/recibo-implementador-r1.json')));
    assert.ok(negado(loopMut(link, wt('GM-2', 'T1'), 'T1 --entrega GM-1')));
  });

  test('ancora-no-secundario: com a sessão num checkout secundário, a lista de isentas é a mesma e o Write do implementador em B-2/T1 passa', () => {
    const doPrincipal = raizesDeAnel([R], R).isentas.slice().sort();
    const doSecundario = raizesDeAnel([SEC], R).isentas.slice().sort();
    assert.deepEqual(doSecundario, doPrincipal);
    assert.ok(doSecundario.includes(wt('B-2', 'T1')));
    assert.ok(!negado(escreve(SEC, wt('B-2', 'T1'), join(wt('B-2', 'T1'), 'src', 'a.txt'))));
    assert.ok(!negado(loopMut(SEC, wt('GM-1', 'T1'), 'T1 --entrega GM-1')));
    assert.ok(!negado(loopRecibo(SEC, wt('GM-1', 'T1'), '.tmp-gabarito/recibo-implementador-r1.json')));
    assert.ok(negado(loopMut(SEC, wt('GM-2', 'T1'), 'T1 --entrega GM-1')));
  });

  test('sem-registro-no-secundario: a pasta sob o principal sem registro não é isenta com a sessão no secundário', () => {
    assert.ok(!raizesDeAnel([SEC], R).isentas.includes(wt('A-3', 'T1')));
    assert.ok(negado(escreve(SEC, wt('A-3', 'T1'), join(wt('A-3', 'T1'), 'x'))));
    assert.ok(negado(escreve(SEC, wt('A-9'), join(wt('A-9'), 'x'))));
    assert.ok(negado(loopMut(SEC, wt('A-3', 'T1'), 'T1 --entrega A-3')));
  });

  test('raiz-de-entrega-registrada-tambem-como-worktree: pasta que é worktree antiga e tem outra worktree dentro não isenta a de dentro', () => {
    registrar(wt('GM-9', 'sub'), 'wt/GM-9-sub');
    assert.ok(raizesDeAnel([R], R).isentas.includes(wt('GM-9')));
    assert.ok(!raizesDeAnel([R], R).isentas.includes(wt('GM-9', 'sub')));
  });

  test('pasta-de-prefixo-igual: uma pasta irmã que só começa com o nome de worktrees não vale como worktree', () => {
    const irma = `${WTS}-x`;
    mkdirSync(join(irma, 'T1'), { recursive: true });
    assert.ok(negado(loopMut(R, join(irma, 'T1'), 'x')));
    assert.ok(negado(loopMut(R, join(irma, 'T1'), 'T1')));
    assert.ok(negado(loopMut(R, irma, 'x')));
  });

  /** A pasta de registro (`.git/worktrees/<nome>`) da worktree `wt`, achada pelo ponteiro e não pelo nome. */
  const registroDe = (wtDir) => {
    const nome = readdirSync(join(R, '.git', 'worktrees')).find((n) => readFileSync(join(R, '.git', 'worktrees', n, 'gitdir'), 'utf8').trim() === join(wtDir, '.git'));
    assert.ok(nome, `sem registro para ${wtDir}`);
    return join(R, '.git', 'worktrees', nome);
  };

  test('link-no-caminho-nao-isenta: o registro aponta por link da pasta da entrega para fora da raiz (cena 7, terceiro caso)', () => {
    const real = join(realpathSync(dirname(R)), `real-${sessaoNova()}`);
    registrar(join(real, 'T1'), 'wt/L-2-T1');
    symlinkSync(real, wt('L-2'));
    assert.ok(!raizesDeAnel([R], R).isentas.includes(wt('L-2', 'T1')), 'ainda sem o ponteiro pelo link');
    writeFileSync(join(registroDe(join(real, 'T1')), 'gitdir'), `${join(wt('L-2', 'T1'), '.git')}\n`);
    assert.ok(raizesDeAnel([R], R).todas.includes(wt('L-2', 'T1')), 'o registro vale como raiz do anel');
    assert.ok(!raizesDeAnel([R], R).isentas.includes(wt('L-2', 'T1')), 'o link passa pela pasta da entrega');
    assert.ok(negado(escreve(R, wt('L-2', 'T1'), join(wt('L-2', 'T1'), 'x'))));
  });

  test('registro-sem-gitdir-de-git-nao-isenta: ponteiro que não termina em .git não vale, mesmo com a pasta e o ramo certos', () => {
    registrar(wt('A-8', 'T1'), 'wt/A-8-T1');
    assert.ok(raizesDeAnel([R], R).isentas.includes(wt('A-8', 'T1')));
    writeFileSync(join(wt('A-8', 'T1'), 'x'), '');
    writeFileSync(join(registroDe(wt('A-8', 'T1')), 'gitdir'), `${join(wt('A-8', 'T1'), 'x')}\n`);
    assert.ok(!raizesDeAnel([R], R).isentas.includes(wt('A-8', 'T1')));
    assert.ok(!raizesDeAnel([R], R).todas.includes(wt('A-8', 'T1')));
  });

  test('nome-fora-da-forma: entrega ou task que não começa por letra ou dígito não é isenta nem aceita o comando', () => {
    registrar(wt('-x', 'T1'), 'wt/-x-T1');
    registrar(wt('A-1', '_t'), 'wt/A-1-_t');
    for (const [e, t] of [['-x', 'T1'], ['A-1', '_t']]) {
      assert.ok(raizesDeAnel([R], R).todas.includes(wt(e, t)), 'registrada');
      assert.ok(!raizesDeAnel([R], R).isentas.includes(wt(e, t)), `${e}/${t}`);
      assert.ok(negado(escreve(R, wt(e, t), join(wt(e, t), 'x'))));
      assert.ok(negado(loopMut(R, wt(e, t), `${t} --entrega ${e}`)));
      assert.ok(negado(loopRecibo(R, wt(e, t), '.tmp-gabarito/r.json')));
    }
  });
});
