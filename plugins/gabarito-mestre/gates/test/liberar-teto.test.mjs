/**
 * REQ-LOOP-2 (spec r12, emenda do dono): a saída do teto de rodadas é só do humano, por `/gabarito-mestre:liberar <task>`.
 * Skill com `disable-model-invocation: true` + hook `UserPromptExpansion` (`liberar-teto.mjs`) que grava `task.reaberta {origem:"dono"}`.
 * Cada caso sobe um repositório git descartável e roda o adaptador real com o stdin do TUI (medido no spike A1, 2.1.318).
 *
 * Limite declarado (Q14): sob o mesmo usuário de SO, `node -e` com `diario.append`, `claude -p` aninhado ou entrada falsa neste script
 * gravam um evento válido. O que se testa: nenhum caminho comum grava, e a liberação aparece ao dono (Stop em `concluir`).
 *
 * MUTAÇÕES PRESCRITAS: task-27-mut.json da entrega.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, chmodSync, realpathSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { cpSync, rmSync } from 'node:fs';
import * as V from '../dist/vaga.js';
import * as diario from '../dist/diario.js';
import { jaParou } from '../dist/pouso.js';
import { estadoDe, ordenar, TIPOS_DE_TASK } from '../dist/loop.js';
import { fecharPendenciasNoDiario } from './_adaptador-helpers.mjs';
import { decidir } from '../scripts/liberar-teto.mjs';
import { ESPEC_DO_CLI } from '../scripts/loop.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const GATES = join(AQUI, '..');
const PLUGIN = join(GATES, '..');
const HOOK = join(GATES, 'scripts', 'liberar-teto.mjs');
const LOOP = join(GATES, 'scripts', 'loop.mjs');
const STOP = join(GATES, 'scripts', 'stop-loop.mjs');
const SEM_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const COMANDO = 'gabarito-mestre:liberar';

const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
const PLANO = { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }] };
const PLANO2 = { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }, { id: 'T2', deps: [], arquivos: ['b.ts'] }] };

// Relógio real, estritamente crescente: o hook grava com `new Date()` (subprocesso, bem mais de 1 ms depois do último semeado).
let relogio = 0;
const agora = () => (relogio = Math.max(Date.now(), relogio + 1));

/** Repo descartável na branch da entrega, com plano e diário semeado pelo núcleo (nunca à mão). */
function repo({ plano = PLANO, semear = [], branch = 'enabler/GM-10-teste', init = true } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'liberar-')));
  if (init) {
    git(dir, 'init', '-q', '-b', branch);
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: base');
  }
  // GM-21 T3 (REQ-MIG-1, emenda 8): `abrir` e `proxima` exigem gates.suites; a config só dá o que a fixture não tinha, nenhuma asserção muda
  if (init) writeFileSync(join(dir, 'harness.config.json'), JSON.stringify({ gates: { suites: ["echo '# pass 1'"] } }));
  if (init) { git(dir, 'add', 'harness.config.json'); git(dir, 'commit', '-q', '-m', 'chore: config'); } // a worktree nasce do commit: o conferir lê a config dele (r1 MAJOR-1)
  const entregas = join(dir, '.harness', 'entregas', 'GM-10');
  mkdirSync(entregas, { recursive: true });
  if (plano !== null) writeFileSync(join(entregas, 'plano.json'), typeof plano === 'string' ? plano : JSON.stringify(plano));
  const amb = {
    dir,
    entregas,
    semear(lista, sessao = 'loop', relogioDe = agora) {
      for (const [tipo, dados] of lista) {
        const r = diario.append(entregas, sessao, { ts: new Date(relogioDe()).toISOString(), autor: 't@t', sessao, agente: 'orquestrador', tipo, dados });
        assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
      }
      // REQ-APR-2 muda a ordem: o MAJOR do teto abre pendência de aprendizado antes do `parar`; o que a máquina pede fica fechado (só plano legível)
      if (plano !== null && typeof plano === 'object') fecharPendenciasNoDiario(entregas, plano);
    },
    eventos: () => diario.ler(entregas),
    bytes: () => Object.fromEntries(readdirSync(entregas).sort().map((n) => [n, readFileSync(join(entregas, n), 'utf8')])),
  };
  amb.semear(semear);
  return amb;
}

const IMPL = (t) => [['task.iniciada', { task: t, papel: 'implementador' }], ['task.concluida', { task: t, sha: 'a'.repeat(40) }]];
const REPROVA = (t, r) => ['review.veredito', { task: t, veredito: 'REPROVADO', rodada: r, blocker: 0, major: 1 }];
/** pendente → … → no_teto (2 reprovações com achado). */
const ATE_O_TETO = (t) => [...IMPL(t), REPROVA(t, 1), ['task.iniciada', { task: t, papel: 'correcao' }], ['task.concluida', { task: t, sha: 'b'.repeat(40) }], REPROVA(t, 2)];
const APROVA = (t, r) => ['review.veredito', { task: t, veredito: 'APROVADO', rodada: r, blocker: 0, major: 0 }];

/** stdin do TUI (spike A1): command_name, command_args e command_source; `agent_id` só quando vem de subagent. */
const stdinTui = (dir, extra = {}) => ({
  session_id: 'S-dono', cwd: dir, hook_event_name: 'UserPromptExpansion', command_name: COMANDO, command_args: 'T1', command_source: 'plugin', ...extra,
});

function hook(entrada, { cwd, env = {} } = {}) {
  const input = typeof entrada === 'string' ? entrada : JSON.stringify(entrada);
  const r = spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', cwd, env: { ...process.env, ...env } });
  let j = null;
  try { j = r.stdout.trim() === '' ? null : JSON.parse(r.stdout); } catch { /* fica null */ }
  return { rc: r.status, j, out: r.stdout, err: r.stderr };
}
// GM-27 T33 (muda asserção): a conversa que orquestra é a do dono (`S-dono`, a do hook do `/liberar`) e é a dona das tasks em voo: a dona de outra sessão viva não é solta por esta via (a confirmação do dono é a T39)
const SESSAO_DA_DONA = 'S-dono';
const DONA = { sessao: SESSAO_DA_DONA, pid: null, inicio: null, config: 'a'.repeat(12) };
const loop = (dir, ...args) => {
  // GM-27 T8 (REQ-DNO-1): `iniciar` exige a sessão da dona
  const r = spawnSync(process.execPath, [LOOP, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: SESSAO_DA_DONA } });
  let j = null;
  try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
  return { rc: r.status, j, out: r.stdout, err: r.stderr };
};
const donos = (amb) => amb.eventos().filter((e) => e.tipo === 'task.reaberta' && e.dados?.origem === 'dono');
function bloqueou(r, causa) {
  assert.equal(r.rc, 0, `hook sai 0: ${r.err}`);
  assert.equal(r.j?.decision, 'block', `block esperado: ${r.out}`);
  assert.match(String(r.j.reason), causa);
}

test('no-teto: o comando digitado grava 1 evento dono, relido, e proxima despacha a task de novo', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  assert.equal(loop(amb.dir, 'proxima').j.acao.tipo, 'parar');
  const r = hook(stdinTui(amb.dir));
  assert.equal(r.rc, 0, r.err);
  assert.notEqual(r.j?.decision, 'block', r.out);
  const d = donos(amb);
  assert.equal(d.length, 1);
  assert.deepEqual(d[0].dados, { task: 'T1', origem: 'dono' });
  assert.equal(d[0].sessao, 'S-dono');
  const p = loop(amb.dir, 'proxima', '--vivos', '0').j.acao;
  assert.equal(p.tipo, 'despachar');
  assert.deepEqual(p.itens.map((i) => [i.task, i.papel]), [['T1', 'implementador']]);
  assert.match(String(r.j?.systemMessage), /T1/);
});

test('fora-do-teto: pendente, em voo, aprovada e integrada recusam com a causa e 0 bytes novos no diário', () => {
  const casos = {
    pendente: [],
    concluida: IMPL('T1'),
    reprovada: [...IMPL('T1'), REPROVA('T1', 1)],
    aprovada: [...IMPL('T1'), APROVA('T1', 1)],
    integrada: [...IMPL('T1'), APROVA('T1', 1), ['task.integrada', { task: 'T1', sha: 'a'.repeat(40) }]],
  };
  for (const [estado, eventos] of Object.entries(casos)) {
    const amb = repo({ semear: eventos });
    const antes = amb.bytes();
    bloqueou(hook(stdinTui(amb.dir)), /nao_esta_no_teto/);
    assert.deepEqual(amb.bytes(), antes, `${estado}: diário intacto`);
  }
});

// GM-23 T5 (REQ-TETO-4, S6, N4): a task em voo SEM a retomada gasta não é órfã (o agente pode estar vivo): `nao_orfa`, e não o `nao_esta_no_teto` das demais
test('liberar-em-voo-sem-retomada-gasta-recusa (MT4-c): implementando, em_revisao e corrigindo sem retomada ⇒ nao_orfa e 0 bytes; a liberação do dono e a bloqueada não contam como retomada', () => {
  const casos = {
    implementando: [['task.iniciada', { task: 'T1', papel: 'implementador' }]],
    em_revisao: [...IMPL('T1'), ['task.iniciada', { task: 'T1', papel: 'revisor' }]],
    corrigindo: [...IMPL('T1'), REPROVA('T1', 1), ['task.iniciada', { task: 'T1', papel: 'correcao' }]],
    'implementando depois da liberação do dono': [['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.reaberta', { task: 'T1', origem: 'dono' }], ['task.iniciada', { task: 'T1', papel: 'implementador' }]],
    'implementando depois do bloqueio': [['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.bloqueada', { task: 'T1', negacao: 'barrou' }], ['task.iniciada', { task: 'T1', papel: 'implementador' }]],
  };
  for (const [nome, eventos] of Object.entries(casos)) {
    const amb = repo({ semear: eventos });
    const antes = amb.bytes();
    bloqueou(hook(stdinTui(amb.dir)), /nao_orfa/);
    assert.deepEqual(amb.bytes(), antes, `${nome}: diário intacto`);
    assert.equal(donos(amb).length, nome === 'implementando depois da liberação do dono' ? 1 : 0, nome);
  }
  // a retomada que já devolveu a task (pendente) não faz dela órfã: segue `nao_esta_no_teto`
  const devolvida = repo({ semear: [['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.reaberta', { task: 'T1', origem: 'retomada' }]] });
  bloqueou(hook(stdinTui(devolvida.dir)), /nao_esta_no_teto/);
});

// GM-23 T5 (REQ-TETO-4, S6, N4): a órfã (em voo, retomada gasta) sai por `/liberar`, ao MESMO destino da retomada, e o `proxima` real despacha o papel certo
const ORFA = {
  implementando: { eventos: [['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA }], ['task.reaberta', { task: 'T1', origem: 'retomada' }], ['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA }]], estado: 'pendente', papel: 'implementador' },
  em_revisao: { eventos: [...IMPL('T1'), ['task.iniciada', { task: 'T1', papel: 'revisor', dono: DONA }], ['task.reaberta', { task: 'T1', origem: 'retomada' }], ['task.iniciada', { task: 'T1', papel: 'revisor', dono: DONA }]], estado: 'concluida', papel: 'revisor' },
  corrigindo: { eventos: [...IMPL('T1'), REPROVA('T1', 1), ['task.iniciada', { task: 'T1', papel: 'correcao', dono: DONA }], ['task.reaberta', { task: 'T1', origem: 'retomada' }], ['task.iniciada', { task: 'T1', papel: 'correcao', dono: DONA }]], estado: 'reprovada', papel: 'correcao' },
};
const estadoDoDiario = (amb, task = 'T1') => {
  const o = ordenar(amb.eventos());
  return estadoDe(o.eventos.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task));
};
for (const [estado, c] of Object.entries(ORFA)) {
  const nome = { implementando: 'liberar-orfa-volta-pendente', em_revisao: 'liberar-orfa-em-revisao-volta-concluida', corrigindo: 'liberar-orfa-corrigindo-volta-reprovada' }[estado];
  test(`${nome} (P9): ${estado} com a retomada gasta ⇒ /liberar grava 1 task.reaberta dono, a task vai a ${c.estado} (rodada mantida), o proxima real despacha ${c.papel} e a mensagem manda parar o agente vivo`, () => {
    const amb = repo({ semear: c.eventos });
    const antes = estadoDoDiario(amb);
    assert.equal(antes.estado, estado);
    const p0 = loop(amb.dir, 'proxima', '--vivos', '0').j.acao;
    assert.deepEqual([p0.tipo, p0.motivo, p0.task], ['parar', 'nao_conseguiu', 'T1'], 'orfa-sem-bloqueio-para-nao-conseguiu: antes do /liberar o loop para sem bloqueio_guarda');
    const r = hook(stdinTui(amb.dir));
    assert.equal(r.rc, 0, r.err);
    assert.notEqual(r.j?.decision, 'block', r.out);
    assert.equal(donos(amb).length, 1);
    assert.deepEqual(donos(amb)[0].dados, { task: 'T1', origem: 'dono' });
    assert.equal(donos(amb)[0].sessao, 'S-dono');
    const depois = estadoDoDiario(amb);
    assert.equal(depois.estado, c.estado);
    assert.equal(depois.rodada, c.estado === 'pendente' ? 0 : antes.rodada, 'rodada mantida fora de pendente');
    assert.match(String(r.j?.systemMessage), /T1/);
    assert.match(String(r.j?.systemMessage), new RegExp(`volta a ${c.estado}`));
    assert.match(String(r.j?.systemMessage), /rodada mantida/);
    assert.match(String(r.j?.systemMessage), /Se ainda há agente desta task vivo, pare-o/);
    assert.doesNotMatch(String(r.j?.systemMessage), /rodada 0\.|do teto de rodadas/);
    const p = loop(amb.dir, 'proxima', '--vivos', '0').j.acao;
    assert.equal(p.tipo, 'despachar', JSON.stringify(p));
    assert.deepEqual(p.itens.map((i) => [i.task, i.papel]), [['T1', c.papel]]);
  });
}

// GM-34 T1 (REQ-TET-2): a vez devolvida pelo progresso da task tira a órfã de `orfa`: o `/liberar` recusa `nao_orfa`; com a vez gasta, libera como hoje
test('liberar-orfa-com-retomada-devolvida: concluida ou veredito depois da retomada ⇒ nao_orfa e 0 bytes; sem progresso depois dela, libera', () => {
  const devolvidas = {
    'concluida depois da retomada': [['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA }], ['task.reaberta', { task: 'T1', origem: 'retomada' }], ['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA }], ...IMPL('T1').slice(-1), ['task.iniciada', { task: 'T1', papel: 'revisor', dono: DONA }]],
    'veredito depois da retomada': [...IMPL('T1'), ['task.iniciada', { task: 'T1', papel: 'revisor', dono: DONA }], ['task.reaberta', { task: 'T1', origem: 'retomada' }], ['task.iniciada', { task: 'T1', papel: 'revisor', dono: DONA }], REPROVA('T1', 1), ['task.iniciada', { task: 'T1', papel: 'correcao', dono: DONA }]],
  };
  for (const [nome, eventos] of Object.entries(devolvidas)) {
    const amb = repo({ semear: eventos });
    const antes = amb.bytes();
    bloqueou(hook(stdinTui(amb.dir)), /nao_orfa/);
    assert.deepEqual(amb.bytes(), antes, `${nome}: diário intacto`);
    assert.equal(donos(amb).length, 0, nome);
  }
  const gasta = repo({ semear: ORFA.em_revisao.eventos });
  const r = hook(stdinTui(gasta.dir));
  assert.equal(r.rc, 0, r.err);
  assert.equal(donos(gasta).length, 1, 'vez gasta: libera como hoje');
});
test('liberar-orfa-nao-mexe-nos-achados: a órfã em corrigindo precisa dos achados da rodada reprovada; só o teto os arquiva', () => {
  const amb = repo({ semear: ORFA.corrigindo.eventos });
  mkdirSync(tmpDe(amb), { recursive: true });
  writeFileSync(achadosDe(amb, 1), 'ACHADOS DA RODADA 1\n');
  assert.equal(hook(stdinTui(amb.dir)).rc, 0);
  assert.equal(donos(amb).length, 1);
  assert.equal(readFileSync(achadosDe(amb, 1), 'utf8'), 'ACHADOS DA RODADA 1\n', 'o arquivo da rodada segue onde está');
  assert.deepEqual(readdirSync(tmpDe(amb)).filter((n) => /^ciclo-/.test(n)), []);
});

test('liberar-orfa-concluir-tardio-recusa: o agente atrasado de implementando/corrigindo não grava task.concluida depois da liberação (pendente e reprovada não a aceitam); 0 bytes', () => {
  for (const estado of ['implementando', 'corrigindo']) {
    const amb = repo({ semear: ORFA[estado].eventos });
    assert.equal(hook(stdinTui(amb.dir)).rc, 0);
    assert.equal(loop(amb.dir, 'abrir', 'T1').j?.ok, true, 'worktree para o concluir');
    const antes = amb.bytes();
    const r = loop(amb.dir, 'concluir', 'T1');
    assert.equal(r.rc, 1, `${estado}: ${r.out}${r.err}`);
    assert.equal(r.j.erro, 'transicao_invalida', estado);
    assert.deepEqual(amb.bytes(), antes, `${estado}: o diário não muda`);
  }
});

test('liberar-orfa-em-revisao-veredito-tardio-aceito: o revisor atrasado de em_revisao grava o veredito depois da liberação (concluida o aceita: é o mesmo sha) e o estado segue a tabela', () => {
  const amb = repo();
  const sha = git(amb.dir, 'rev-parse', 'HEAD').stdout.trim(); // o `iniciar revisor` carrega o sha que a branch da task tem ao nascer: o APROVADO o copia e o HEAD tem de ser ele
  amb.semear(ORFA.em_revisao.eventos.map(([tipo, dados]) => [tipo, tipo === 'task.iniciada' && dados.papel === 'revisor' ? { ...dados, sha } : dados]));
  assert.equal(loop(amb.dir, 'abrir', 'T1').j?.ok, true);
  assert.equal(hook(stdinTui(amb.dir)).rc, 0);
  assert.equal(estadoDoDiario(amb).estado, 'concluida');
  const r = loop(amb.dir, 'veredito', 'T1', 'APROVADO', '1', '0', '0');
  assert.equal(r.rc, 0, r.out + r.err);
  assert.deepEqual(estadoDoDiario(amb), { estado: 'aprovada', rodada: 1 });
});

test('liberar-teto-igual: o teto segue saindo como antes (pendente, rodada 0, mensagem do teto) e arquiva os achados', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  mkdirSync(tmpDe(amb), { recursive: true });
  writeFileSync(achadosDe(amb, 1), 'VELHOS\n');
  const r = hook(stdinTui(amb.dir));
  assert.equal(r.rc, 0, r.err);
  assert.deepEqual(estadoDoDiario(amb), { estado: 'pendente', rodada: 0 });
  assert.match(String(r.j?.systemMessage), /liberada do teto de rodadas pelo dono.*recomeça em pendente, rodada 0\./);
  assert.doesNotMatch(String(r.j?.systemMessage), /pare-o|órfã/);
  assert.equal(existsSync(achadosDe(amb, 1)), false);
  assert.equal(readFileSync(join(tmpDe(amb), 'ciclo-1', 'review-r1.md'), 'utf8'), 'VELHOS\n');
});

test('so-a-task-pedida: outra task no teto não libera T1', () => {
  const amb = repo({ plano: PLANO2, semear: ATE_O_TETO('T2') });
  const antes = amb.bytes();
  bloqueou(hook(stdinTui(amb.dir)), /nao_esta_no_teto/);
  assert.deepEqual(amb.bytes(), antes);
  assert.equal(hook(stdinTui(amb.dir, { command_args: 'T2' })).rc, 0);
  assert.equal(donos(amb).length, 1);
  assert.equal(donos(amb)[0].dados.task, 'T2');
});

test('dado-ruim: task fora do plano, diário corrompido, plano ausente ou inválido, fora de repo ⇒ block com a causa e nada gravado', () => {
  const fora = repo({ semear: ATE_O_TETO('T1') });
  let antes = fora.bytes();
  bloqueou(hook(stdinTui(fora.dir, { command_args: 'T9' })), /task_fora_do_plano/);
  assert.deepEqual(fora.bytes(), antes);

  const torto = repo({ semear: ATE_O_TETO('T1') });
  const arq = join(torto.entregas, readdirSync(torto.entregas).find((n) => n.startsWith('events.')));
  writeFileSync(arq, `${readFileSync(arq, 'utf8')}isto não é json\n`);
  antes = torto.bytes();
  bloqueou(hook(stdinTui(torto.dir)), /diario_ilegivel/);
  assert.deepEqual(torto.bytes(), antes);

  const quebrado = repo({ semear: ATE_O_TETO('T1') });
  quebrado.semear([['task.integrada', { task: 'T1', sha: 'c'.repeat(40) }]]); // fraude: integrar no teto
  antes = quebrado.bytes();
  bloqueou(hook(stdinTui(quebrado.dir)), /diario_invalido|transicao_invalida|diario_ilegivel/);
  assert.deepEqual(quebrado.bytes(), antes);

  const semPlano = repo({ plano: null, semear: [] });
  bloqueou(hook(stdinTui(semPlano.dir)), /plano_ausente/);
  assert.deepEqual(semPlano.bytes(), {});

  const planoRuim = repo({ plano: '{ não é json' });
  bloqueou(hook(stdinTui(planoRuim.dir)), /plano_invalido/);

  const foraDeRepo = realpathSync(mkdtempSync(join(tmpdir(), 'liberar-sem-git-')));
  bloqueou(hook(stdinTui(foraDeRepo), { cwd: foraDeRepo }), /./);
  assert.deepEqual(readdirSync(foraDeRepo), []);
});

test('branch-sem-entrega: não adivinha a entrega, block e nada gravado', () => {
  const amb = repo({ semear: ATE_O_TETO('T1'), branch: 'main' });
  const antes = amb.bytes();
  bloqueou(hook(stdinTui(amb.dir)), /entrega_nao_inferida/);
  assert.deepEqual(amb.bytes(), antes);
});

test('agent_id: pedido vindo de subagent é recusado, nada gravado', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  const antes = amb.bytes();
  bloqueou(hook(stdinTui(amb.dir, { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-implementador' })), /agent|subagent/i);
  assert.deepEqual(amb.bytes(), antes);
  assert.equal(donos(amb).length, 0);
  bloqueou(hook(stdinTui(amb.dir, { agent_id: '' })), /agent|subagent/i); // presença, não valor
  assert.deepEqual(amb.bytes(), antes);
});

test('comando-alheio vindo de subagent: sai 0, calado, sem block (command_name antes de agent_id)', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  const antes = amb.bytes();
  const r = hook(stdinTui(amb.dir, { command_name: 'gsd-help', agent_id: 'a1' }));
  assert.equal(r.rc, 0, r.err);
  assert.equal(r.out.trim(), '');
  assert.deepEqual(amb.bytes(), antes);
});

test('comando-alheio: outro command_name sai 0, calado, sem efeito (mesmo no teto)', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  const antes = amb.bytes();
  for (const nome of ['gabarito-mestre:gabarito', 'outro:liberar', 'liberar', 'gabarito-mestre:liberar-tudo', '']) {
    const r = hook(stdinTui(amb.dir, { command_name: nome, command_args: '../x' }));
    assert.equal(r.rc, 0, nome);
    assert.equal(r.out, '', `${nome}: sem saída`);
  }
  assert.deepEqual(amb.bytes(), antes);
});

test('args-invalidos: vazio, com espaço, caminho e metacaractere ⇒ block, nada gravado', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  const antes = amb.bytes();
  for (const args of ['', ' ', 'T1 T2', ' T1', 'T1 ', '../x', '..', 'T1/../T2', 'T1;ls', '$(id)', 'T1\nT2', 'x'.repeat(40)]) {
    bloqueou(hook(stdinTui(amb.dir, { command_args: args })), /./);
    assert.deepEqual(amb.bytes(), antes, JSON.stringify(args));
  }
  bloqueou(hook(stdinTui(amb.dir, { command_args: undefined })), /./);
  bloqueou(hook(stdinTui(amb.dir, { command_args: 7 })), /./);
  assert.deepEqual(amb.bytes(), antes);
});

test('stdin-ruim: ausente, não JSON ou não objeto ⇒ block (fail-closed), nada gravado', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  const antes = amb.bytes();
  for (const entrada of ['', 'não é json', '[]', 'null', '"T1"']) bloqueou(hook(entrada, { cwd: amb.dir }), /stdin|entrada/i);
  assert.deepEqual(amb.bytes(), antes);
});

test('CLI: nenhum argumento do loop.mjs produz a liberação do dono (uso, rc 2) e nada é gravado', () => {
  // GM-14 T36 (FIEL-15): `liberar` existe, mas só `--origem sombra --hash <h>`; sem elas ou com `--origem dono` é uso, recusado pela tabela de argumentos.
  const amb = repo({ semear: ATE_O_TETO('T1') });
  const antes = amb.bytes();
  const h = 'e'.repeat(64);
  const casos = [
    [['liberar', 'T1'], /liberar exige --origem/],
    [['liberar', 'T1', '--sessao', 'dono'], /liberar exige --origem/],
    [['liberar', 'T1', '--hash', h], /liberar exige --origem/],
    [['liberar', 'T1', '--origem', 'dono', '--hash', h], /só aceita --origem sombra/],
    [['liberar', 'T1', '--origem', 'dono', '--hash', h, '--sessao', 'dono'], /só aceita --origem sombra/],
    [['liberar', 'T1', '--dono'], /argumento desconhecido para liberar: --dono/],
    [['liberarTeto', 'T1'], /desconhecido ou ausente/],
    [['reabrir', 'T1', '--origem', 'dono'], /reabrir só aceita --origem sombra ou nenhuma/],
    [['adiar', 'T1', '--motivo', 'x', '--origem', 'dono', '--fonte', 'f'], /adiar só aceita --origem sombra/],
    [['cortar', 'T1', '--motivo', 'x', '--origem', 'dono', '--fonte', 'f'], /cortar só aceita --origem sombra/],
  ];
  for (const [args, re] of casos) {
    const r = loop(amb.dir, ...args);
    assert.equal(r.rc, 2, args.join(' '));
    assert.equal(r.j?.ok, false, args.join(' '));
    assert.equal(r.j?.erro, 'uso', args.join(' '));
    assert.match(r.j.mensagem, re, args.join(' '));
  }
  assert.deepEqual(amb.bytes(), antes, 'diário relido byte a byte: nada gravado');
  assert.equal(amb.eventos().filter((e) => e.tipo === 'task.reaberta').length, 0, 'nenhuma task.reaberta');
});

test('reabrir-no-teto-continua-no-teto: o modelo não sai do teto pelo CLI', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  const r = loop(amb.dir, 'reabrir', 'T1');
  assert.equal(r.rc, 0, r.out);
  assert.equal(amb.eventos().at(-1).dados.origem, 'retomada');
  const p = loop(amb.dir, 'proxima', '--vivos', '0').j.acao;
  assert.equal(p.tipo, 'parar');
  assert.equal(p.motivo, 'teto_rodadas');
  assert.equal(donos(amb).length, 0);
});

test('depois-da-liberacao: veredito atrasado recebe transicao_invalida e nada é gravado (fato 3)', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  assert.equal(hook(stdinTui(amb.dir)).rc, 0);
  const antes = amb.bytes();
  const r = loop(amb.dir, 'veredito', 'T1', 'APROVADO', '3', '0', '0');
  assert.equal(r.j?.erro, 'transicao_invalida');
  assert.deepEqual(amb.bytes(), antes);
});

test('liberar-reprovar-duas-vezes: novo teto, nova liberação vale, e o loop.parar do segundo teto é regravável (jaParou)', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  amb.semear([['loop.parar', { motivo: 'teto_rodadas' }]]);
  assert.equal(jaParou(amb.eventos()), true, 'sem liberação, parar não se repete');
  assert.equal(hook(stdinTui(amb.dir)).rc, 0);
  assert.equal(jaParou(amb.eventos()), false, 'a liberação conta como progresso: o próximo teto regrava loop.parar');
  amb.semear(ATE_O_TETO('T1'));
  assert.equal(jaParou(amb.eventos()), false);
  const p = loop(amb.dir, 'proxima', '--vivos', '0').j.acao;
  assert.deepEqual([p.tipo, p.motivo, p.task], ['parar', 'teto_rodadas', 'T1']);
  amb.semear([['loop.parar', { motivo: 'teto_rodadas' }]]);
  assert.equal(jaParou(amb.eventos()), true);
  assert.equal(hook(stdinTui(amb.dir)).rc, 0, 'segunda liberação');
  assert.equal(donos(amb).length, 2);
  assert.equal(loop(amb.dir, 'proxima', '--vivos', '0').j.acao.tipo, 'despachar');
});

/** ATE_O_TETO com a última linha `ms` à frente do agora, em outra sessão (`loop`) que a do dono. */
const semearComRelogioAdiante = (amb, aFrente) => {
  const lista = ATE_O_TETO('T1');
  let i = 0;
  amb.semear(lista, 'loop', () => (++i === lista.length ? aFrente : Date.now() - 60000 + i));
};

for (const [nome, aFrente] of [['3 s no futuro', () => Date.now() + 3000], ['em 2099', () => Date.parse('2099-01-01T00:00:00Z')]]) {
  test(`relogio-adiante (${nome}): outra sessão ⇒ block com a causa verdadeira, diário igual byte a byte, 3 tentativas = 0 eventos; a mesma sessão libera`, () => {
    const amb = repo();
    semearComRelogioAdiante(amb, aFrente());
    const antes = amb.bytes();
    for (let i = 0; i < 3; i += 1) {
      const r = hook(stdinTui(amb.dir));
      bloqueou(r, /relogio_do_diario/);
      assert.doesNotMatch(String(r.j.reason), /evento_nao_gravado/, 'o evento NÃO foi gravado: o código não pode dizer o contrário');
      assert.equal(r.j.systemMessage, undefined);
      assert.deepEqual(amb.bytes(), antes);
    }
    assert.equal(donos(amb).length, 0);
    assert.equal(loop(amb.dir, 'proxima', '--vivos', '0').j.acao.tipo, 'parar', 'a task segue no teto');
    // Mesma sessão do diário: a ordem é por seq, o evento cai depois do teto e a liberação vale.
    const ok = hook(stdinTui(amb.dir, { session_id: 'loop' }));
    assert.notEqual(ok.j?.decision, 'block', ok.out);
    assert.equal(donos(amb).length, 1);
    assert.equal(loop(amb.dir, 'proxima', '--vivos', '0').j.acao.tipo, 'despachar');
  });
}

test('relido: evento que o disco mostra sem efeito não vira sucesso, e o código não diz "não gravado"', () => {
  // O que só o disco revela: o projetado passou, mas o relido não bate. Provoca trocando o plano de lugar entre as duas leituras é
  // impossível sem corrida; então o teste fixa o contrato de nomes: o código da releitura não é o de "nada gravado".
  const fonte = readFileSync(LOOP, 'utf8');
  const trecho = fonte.slice(fonte.indexOf('export function liberarTeto'));
  assert.match(trecho, /'liberacao_sem_efeito'/);
  assert.doesNotMatch(trecho, /Falha\('evento_nao_gravado', `a liberação/);
});

test('gravacao-falha: diário sem permissão de escrita ⇒ block com a causa, nunca sucesso (contrato)', { skip: SEM_ROOT && 'root ignora permissão' }, () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  const antes = amb.bytes();
  chmodSync(amb.entregas, 0o555);
  try {
    const r = hook(stdinTui(amb.dir));
    bloqueou(r, /evento_nao_gravado|nao gravado|não gravado/i);
    assert.equal(r.j.systemMessage, undefined);
  } finally {
    chmodSync(amb.entregas, 0o755);
  }
  assert.deepEqual(amb.bytes(), antes);
  assert.equal(donos(amb).length, 0);
});

// ── T28: liberar não herda os achados do ciclo anterior (review-final-delta D1) ─────────────────────────────────────
const wtDe = (amb, t = 'T1') => [join(amb.dir, '.harness', 'worktrees', 'GM-10', t), join(amb.dir, '.harness', 'worktrees', t)].find((p) => existsSync(p)) ?? join(amb.dir, '.harness', 'worktrees', t);
const tmpDe = (amb, t = 'T1') => join(wtDe(amb, t), '.tmp-gabarito');
const achadosDe = (amb, r, t = 'T1') => join(tmpDe(amb, t), `review-r${r}.md`);
/** Worktree real (pelo CLI) com os achados do ciclo que bateu no teto. */
function comAchadosVelhos(amb, t = 'T1') {
  const ab = loop(amb.dir, 'abrir', t);
  assert.equal(ab.rc, 0, ab.out + ab.err);
  writeFileSync(achadosDe(amb, 1, t), `ACHADOS VELHOS r1 ${t}\n`);
  writeFileSync(achadosDe(amb, 2, t), `ACHADOS VELHOS r2 ${t}\n`);
}
const lsTmp = (amb, t = 'T1') => readdirSync(tmpDe(amb, t)).sort();

test('D1-costura: hook real libera; o REPROVADO do ciclo novo exige arquivo do revisor novo e proxima nunca aponta achado velho', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  comAchadosVelhos(amb);
  const r = hook(stdinTui(amb.dir));
  assert.equal(r.rc, 0, r.err);
  assert.notEqual(r.j?.decision, 'block', r.out);
  assert.deepEqual(lsTmp(amb).filter((n) => n.startsWith('review-')), [], 'nenhum achado velho no caminho');
  assert.equal(readFileSync(join(tmpDe(amb), 'ciclo-1', 'review-r1.md'), 'utf8'), 'ACHADOS VELHOS r1 T1\n', 'movido, conteúdo intacto');
  assert.ok(readFileSync(join(tmpDe(amb), 'ciclo-1', 'review-r2.md'), 'utf8').includes('r2'));
  const ab = loop(amb.dir, 'abrir', 'T1');
  assert.equal(ab.j?.ja_aberta, true);
  const g = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'feat(GM-10): trabalho'], { cwd: wtDe(amb), encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr);
  for (const a of [['iniciar', 'T1', 'implementador'], ['concluir', 'T1'], ['iniciar', 'T1', 'revisor']]) {
    const x = loop(amb.dir, ...a);
    assert.equal(x.rc, 0, `${a.join(' ')}: ${x.out}${x.err}`);
  }
  const antes = amb.bytes();
  const sem = loop(amb.dir, 'veredito', 'T1', 'REPROVADO', '1', '0', '1');
  assert.equal(sem.j?.erro, 'achados_ausentes', sem.out);
  assert.deepEqual(amb.bytes(), antes, 'nada gravado');
  writeFileSync(achadosDe(amb, 1), '- MAJOR 1: achado NOVO (a.ts:1)\n');
  const ok = loop(amb.dir, 'veredito', 'T1', 'REPROVADO', '1', '0', '1');
  assert.equal(ok.rc, 0, ok.out + ok.err);
  fecharPendenciasNoDiario(amb.entregas, PLANO); // REQ-APR-2 muda a ordem: o MAJOR do veredito novo abre pendência antes da correção
  const p = loop(amb.dir, 'proxima', '--vivos', '0').j.acao;
  assert.equal(p.tipo, 'despachar');
  assert.equal(p.itens[0].papel, 'correcao');
  assert.equal(realpathSync(p.itens[0].achados), realpathSync(achadosDe(amb, 1)));
  assert.match(readFileSync(p.itens[0].achados, 'utf8'), /NOVO/);
});

test('D1-sem-worktree: worktree ausente ⇒ nada a mover, libera e não cria nada', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  assert.equal(hook(stdinTui(amb.dir)).rc, 0);
  assert.equal(donos(amb).length, 1);
  assert.deepEqual(readdirSync(amb.dir).filter((n) => n === '.harness' || n.startsWith('.tmp')), ['.harness']);
  assert.deepEqual(readdirSync(join(amb.dir, '.harness')).sort(), ['entregas']);
});

test('D1-sem-tmp: worktree sem .tmp-gabarito, ou com .tmp-gabarito sem achados ⇒ libera sem criar ciclo', () => {
  const a = repo({ semear: ATE_O_TETO('T1') });
  mkdirSync(wtDe(a), { recursive: true });
  assert.equal(hook(stdinTui(a.dir)).rc, 0);
  assert.equal(donos(a).length, 1);
  assert.deepEqual(readdirSync(wtDe(a)), []);
  const b = repo({ semear: ATE_O_TETO('T1') });
  mkdirSync(tmpDe(b), { recursive: true });
  writeFileSync(join(tmpDe(b), 'outro.txt'), 'x');
  assert.equal(hook(stdinTui(b.dir)).rc, 0);
  assert.deepEqual(lsTmp(b), ['outro.txt']);
});

test('D1-symlink: .tmp-gabarito symlink ⇒ block, 0 eventos, nada movido fora', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  const fora = realpathSync(mkdtempSync(join(tmpdir(), 'liberar-fora-')));
  writeFileSync(join(fora, 'review-r1.md'), 'x\n');
  mkdirSync(wtDe(amb), { recursive: true });
  symlinkSync(fora, tmpDe(amb));
  const antes = amb.bytes();
  bloqueou(hook(stdinTui(amb.dir)), /tmpdir_invalido|symlink/);
  assert.deepEqual(amb.bytes(), antes);
  assert.equal(donos(amb).length, 0);
  assert.deepEqual(readdirSync(fora), ['review-r1.md'], 'nada saiu nem entrou no alvo do symlink');
});

test('D1-rename-falha: diretório sem escrita ⇒ block com causa, 0 eventos, achados no lugar', { skip: SEM_ROOT && 'root ignora permissão' }, () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  comAchadosVelhos(amb);
  const antes = amb.bytes();
  chmodSync(tmpDe(amb), 0o555);
  try {
    const r = hook(stdinTui(amb.dir));
    bloqueou(r, /achados_nao_movidos|mover os achados/);
    assert.equal(r.j.systemMessage, undefined);
  } finally {
    chmodSync(tmpDe(amb), 0o755);
  }
  assert.deepEqual(amb.bytes(), antes);
  assert.equal(donos(amb).length, 0);
  assert.deepEqual(lsTmp(amb).filter((n) => n.startsWith('review-')), ['review-r1.md', 'review-r2.md']);
  assert.equal(loop(amb.dir, 'proxima', '--vivos', '0').j.acao.tipo, 'parar', 'segue no teto');
});

test('D1-gravacao-falha-depois-de-mover: block; achados seguem em ciclo-1, task segue no teto e liberar de novo funciona', { skip: SEM_ROOT && 'root ignora permissão' }, () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  comAchadosVelhos(amb);
  chmodSync(amb.entregas, 0o555);
  try {
    bloqueou(hook(stdinTui(amb.dir)), /evento_nao_gravado|nao gravado|não gravado/i);
  } finally {
    chmodSync(amb.entregas, 0o755);
  }
  assert.equal(donos(amb).length, 0);
  assert.deepEqual(lsTmp(amb).filter((n) => !n.startsWith('.')), ['ciclo-1']);
  assert.deepEqual(readdirSync(join(tmpDe(amb), 'ciclo-1')).sort(), ['review-r1.md', 'review-r2.md']);
  assert.equal(loop(amb.dir, 'proxima', '--vivos', '0').j.acao.tipo, 'parar', 'segue no teto');
  const r = hook(stdinTui(amb.dir));
  assert.notEqual(r.j?.decision, 'block', r.out);
  assert.equal(donos(amb).length, 1);
  assert.deepEqual(lsTmp(amb).filter((n) => !n.startsWith('.')), ['ciclo-1'], 'nada a mover na segunda: não cria ciclo-2 vazio');
});

test('D1-n-proximo-livre: segundo teto move para ciclo-2 sem sobrescrever ciclo-1', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  comAchadosVelhos(amb);
  assert.equal(hook(stdinTui(amb.dir)).rc, 0);
  amb.semear(ATE_O_TETO('T1'));
  writeFileSync(achadosDe(amb, 1), 'SEGUNDO CICLO\n');
  assert.equal(hook(stdinTui(amb.dir)).rc, 0);
  assert.equal(donos(amb).length, 2);
  assert.equal(readFileSync(join(tmpDe(amb), 'ciclo-1', 'review-r1.md'), 'utf8'), 'ACHADOS VELHOS r1 T1\n');
  assert.equal(readFileSync(join(tmpDe(amb), 'ciclo-2', 'review-r1.md'), 'utf8'), 'SEGUNDO CICLO\n');
});

test('D1-recusas: estado fora do teto, args, relógio e diário ruim ⇒ nada movido', () => {
  const fora = repo({ semear: IMPL('T1') });
  comAchadosVelhos(fora);
  bloqueou(hook(stdinTui(fora.dir)), /nao_esta_no_teto/);
  assert.deepEqual(lsTmp(fora).filter((n) => !n.startsWith('.')), ['review-r1.md', 'review-r2.md']);

  const args = repo({ semear: ATE_O_TETO('T1') });
  comAchadosVelhos(args);
  for (const a of ['', 'T1 T2', '../x', 'T9']) bloqueou(hook(stdinTui(args.dir, { command_args: a })), /./);
  bloqueou(hook(stdinTui(args.dir, { agent_id: 'a1' })), /agent|subagent/i);
  assert.deepEqual(lsTmp(args).filter((n) => !n.startsWith('.')), ['review-r1.md', 'review-r2.md']);

  const rel = repo();
  semearComRelogioAdiante(rel, Date.now() + 3000);
  comAchadosVelhos(rel);
  bloqueou(hook(stdinTui(rel.dir)), /relogio_do_diario/);
  assert.deepEqual(lsTmp(rel).filter((n) => !n.startsWith('.')), ['review-r1.md', 'review-r2.md']);
  assert.equal(donos(rel).length, 0);
});

test('D1-so-a-task-pedida: liberar T2 não mexe nos achados de T1', () => {
  const amb = repo({ plano: PLANO2, semear: [...ATE_O_TETO('T1'), ...ATE_O_TETO('T2')] });
  comAchadosVelhos(amb, 'T1');
  comAchadosVelhos(amb, 'T2');
  assert.equal(hook(stdinTui(amb.dir, { command_args: 'T2' })).rc, 0);
  assert.deepEqual(lsTmp(amb, 'T1').filter((n) => !n.startsWith('.')), ['review-r1.md', 'review-r2.md']);
  assert.deepEqual(lsTmp(amb, 'T2').filter((n) => !n.startsWith('.')), ['ciclo-1']);
});

test('D1-fechar: fechar continua removendo .tmp-gabarito com ciclo-1 dentro', () => {
  const amb = repo({ semear: ATE_O_TETO('T1') });
  comAchadosVelhos(amb);
  assert.equal(hook(stdinTui(amb.dir)).rc, 0);
  assert.ok(lsTmp(amb).includes('ciclo-1'));
  const f = loop(amb.dir, 'fechar', 'T1');
  assert.equal(f.rc, 0, f.out + f.err);
  for (const pasta of [join(amb.dir, '.harness', 'worktrees', 'T1'), join(amb.dir, '.harness', 'worktrees', 'GM-10', 'T1')]) assert.equal(existsSync(pasta), false, `a worktree saiu de ${pasta}`);
});

// ── Stop em `concluir` ────────────────────────────────────────────────────────────────────────────────────────────
function stop(dir) {
  const r = spawnSync(process.execPath, [STOP], { input: JSON.stringify({ session_id: 'S1', cwd: dir, hook_event_name: 'Stop' }), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() === '' ? null : JSON.parse(r.stdout);
}
const FIM = (t) => [...IMPL(t), APROVA(t, 1), ['task.integrada', { task: t, sha: 'a'.repeat(40) }]];

test('stop-concluir: com liberação o aviso lista task, hora e sessão; sem liberação segue calado', () => {
  const plano = PLANO;
  const sem = repo({ plano, semear: [...IMPL('T1'), ['task.reaberta', { task: 'T1', origem: 'retomada' }], APROVA('T1', 1), ['task.integrada', { task: 'T1', sha: 'a'.repeat(40) }]] }); // reabertura da retomada não é liberação
  assert.equal(loop(sem.dir, 'proxima', '--vivos', '0').j.acao.tipo, 'concluir');
  assert.equal(stop(sem.dir), null, 'sem liberação do dono (só retomada), concluir é silêncio');

  const com = repo({ plano, semear: ATE_O_TETO('T1') });
  assert.equal(hook(stdinTui(com.dir)).rc, 0);
  com.semear([...IMPL('T1'), APROVA('T1', 1), ['task.integrada', { task: 'T1', sha: 'a'.repeat(40) }]]);
  assert.equal(loop(com.dir, 'proxima', '--vivos', '0').j.acao.tipo, 'concluir');
  const s = stop(com.dir);
  assert.notEqual(s?.decision, 'block');
  assert.match(s?.systemMessage ?? '', /Liberações do teto: T1 \(\d{4}-\d{2}-\d{2}T[\d:.]+Z, S-dono\)/);
  assert.match(s.systemMessage, /Se não foi você, confira o diário/);
});

test('stop-concluir: diário ilegível cai no aviso que já existe, nunca vira concluir', () => {
  const plano = PLANO;
  const amb = repo({ plano, semear: FIM('T1') });
  const arq = join(amb.entregas, readdirSync(amb.entregas).find((n) => n.startsWith('events.')));
  writeFileSync(arq, `${readFileSync(arq, 'utf8')}lixo\n`);
  const s = stop(amb.dir);
  assert.match(s?.systemMessage ?? '', /ilegível/);
  assert.doesNotMatch(s.systemMessage, /Liberações do teto/);
});

// ── Estáticos: skill, hook, texto ao dono ─────────────────────────────────────────────────────────────────────────
const lerPlugin = (...p) => readFileSync(join(PLUGIN, ...p), 'utf8');

test('skill-liberar: disable-model-invocation: true no frontmatter; o corpo manda consultar proxima e não afirma que liberou', () => {
  const t = lerPlugin('skills', 'liberar', 'SKILL.md');
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(t)?.[1] ?? '';
  assert.match(fm, /^name: liberar$/m);
  assert.match(fm, /^disable-model-invocation: true$/m);
  assert.match(fm, /^description: .+/m);
  const corpo = t.slice(t.indexOf('\n---\n', 4));
  assert.match(corpo, /proxima --vivos/);
  assert.match(corpo, /hand-back|agente vivo/i);
  assert.doesNotMatch(corpo, /\bliberei\b|\bfoi liberada\b|\bliberada com sucesso\b/i);
  assert.doesNotMatch(fm, /allowed-tools:.*Write|allowed-tools:.*Edit/);
});

/** Semântica de matcher da doc de hooks: só letras, dígitos, `_` e `|` ⇒ lista exata; qualquer outro caractere ⇒ regex JS. Vazio/`*` casa tudo. */
const casa = (matcher, nome) => {
  if (matcher === undefined || matcher === '' || matcher === '*') return true;
  if (/^[A-Za-z0-9_|]+$/.test(matcher)) return matcher.split('|').includes(nome);
  return new RegExp(matcher).test(nome);
};

test('hooks.json: UserPromptExpansion roda liberar-teto.mjs com onFailure block, e só para o próprio comando (matcher real)', () => {
  // GM-11 T1: o evento ganhou o grupo da emenda (matcher próprio); GM-12 T1: e o do aprovar. O do liberar continua sozinho no seu matcher.
  const todos = JSON.parse(lerPlugin('hooks', 'hooks.json')).hooks.UserPromptExpansion;
  assert.ok(Array.isArray(todos));
  // conjunto nominal (sem fixar o total do produto): os 4 comandos do dono têm o seu grupo, cada um com o seu matcher
  const matchers = todos.map((g) => g.matcher);
  for (const nome of ['liberar', 'emenda', 'aprovar', 'responder']) {
    assert.ok(matchers.includes(`^gabarito-mestre:${nome}$`), `falta o grupo de ${nome}`);
  }
  const h = todos.filter((g) => /liberar-teto\.mjs/.test(JSON.stringify(g)));
  assert.equal(h.length, 1);
  assert.equal(todos.filter((g) => casa(g.matcher, COMANDO)).length, 1, 'só um grupo casa o liberar');
  const cmd = h[0].hooks[0];
  assert.equal(cmd.type, 'command');
  assert.match(cmd.command, /gates\/scripts\/liberar-teto\.mjs/);
  assert.equal(cmd.onFailure, 'block');
  assert.ok(Number.isInteger(cmd.timeout) && cmd.timeout > 0);
  // onFailure: block sem matcher bloquearia todo comando digitado de qualquer plugin quando o script falha.
  assert.equal(typeof h[0].matcher, 'string');
  assert.ok(casa(h[0].matcher, COMANDO), `o matcher ${h[0].matcher} tem de casar ${COMANDO}`);
  for (const alheio of ['gsd-help', 'gabarito-mestre:gabarito-instalar', 'liberar', 'x-gabarito-mestre:liberar', 'gabarito-mestre:liberar-tudo', '']) {
    assert.ok(!casa(h[0].matcher, alheio), `o matcher ${h[0].matcher} não pode casar ${JSON.stringify(alheio)}`);
  }
});

test('gabarito-loop: o teto manda o dono digitar o comando exato', () => {
  const t = lerPlugin('skills', 'gabarito-loop', 'SKILL.md');
  assert.match(t, /\/gabarito-mestre:liberar <task>/);
  assert.match(t, /só o dono libera/i);
});

// ── GM-27 T3 (REQ-SEG-1): os 5 hooks do dono recusam a sessão de vaga sem posse ───────────────────────────────────────────────────────────
// Sessão real nunca: dona e cópia são processos node com nome `claude-*` (link para o node), com teto de vida; o hook roda como filho delas, pelo script real e com stdin.
const SERVIDOR = `
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
const ttl = setTimeout(() => process.exit(0), 100000);
const rl = createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
rl.on('line', (l) => {
  const req = JSON.parse(l);
  const p = spawn(req.cmd, req.args, { env: req.env, cwd: req.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (rc) => process.stdout.write(JSON.stringify({ rid: req.rid, rc, out, err: err.slice(0, 3000) }) + '\\n'));
  p.stdin.end(req.input ?? '');
});
void ttl;
`;

// GM-32 T39 (backlog 392): estes testes sobem `claude` (node com nome de claude) e a posse lê o `ps` pelo PATH herdado. Com o shim `ps-ilegivel` no PATH (o CI sem permissão para a tabela) o block
// é o certo (D6), e não o que estes testes provam: eles montam o PATH sem o shim. Sem o shim no PATH, é o mesmo PATH de antes.
const SEM_SHIM = (caminho) => String(caminho ?? '').split(':').filter((d) => !/(^|\/)fixtures\/gm27\/ps-ilegivel\/?$/.test(d)).join(':');
const PATH_REAL = SEM_SHIM(process.env.PATH);
/** Roda `fn` (que lê o `ps` neste processo) com o PATH sem o shim, e devolve o PATH como estava. */
const comPathReal = (fn) => {
  const antes = process.env.PATH;
  process.env.PATH = PATH_REAL;
  try { return fn(); } finally { process.env.PATH = antes; }
};

class Claude {
  constructor(cen, nome, extra = []) {
    const link = join(cen.bin, nome);
    if (!existsSync(link)) symlinkSync(process.execPath, link);
    this.p = spawn(link, [cen.servidor, ...extra], { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: PATH_REAL } });
    this.pid = this.p.pid;
    this.pendentes = new Map();
    this.n = 0;
    this.saiu = new Promise((ok) => this.p.on('exit', ok));
    createInterface({ input: this.p.stdout }).on('line', (l) => { const r = JSON.parse(l); this.pendentes.get(r.rid)?.(r); this.pendentes.delete(r.rid); });
    cen.sessoes.push(this);
  }

  exec({ args, env, input, cwd }) {
    const rid = ++this.n;
    return new Promise((ok, falha) => {
      const t = setTimeout(() => falha(new Error(`sessão sem resposta: ${args.join(' ').slice(0, 120)}`)), 60000);
      this.pendentes.set(rid, (x) => { clearTimeout(t); ok(x); });
      this.p.stdin.write(`${JSON.stringify({ rid, cmd: process.execPath, args, env, input, cwd })}\n`);
    });
  }
}

const HOOKS_DO_DONO = [
  ['responder', 'responder', 'S1:1 1'],
  ['comando-dono', 'reabrir-entrega', 'GM-10'],
  ['aprovar-spec', 'aprovar', ''],
  ['emenda-dono', 'emenda', 'aprovar 3'],
  ['liberar-teto', 'liberar', 'T1'],
];

function cenarioVaga() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm27-t3-')));
  const cen = { base, estado: join(base, 'estado'), bin: join(base, 'bin'), home: join(base, 'home'), servidor: join(base, 'servidor.mjs'), sessoes: [] };
  for (const d of [cen.estado, cen.bin, cen.home]) mkdirSync(d, { recursive: true });
  writeFileSync(cen.servidor, SERVIDOR);
  cen.claude = (nome, extra) => new Claude(cen, nome, extra);
  cen.env = (token) => ({
    PATH: PATH_REAL, HOME: cen.home, TMPDIR: base, GABARITO_ESTADO_DIR: cen.estado, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
    ...(token === undefined ? {} : { GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: token }),
  });
  cen.reservar = () => {
    const token = randomBytes(24).toString('hex');
    const r = V.mudarReserva('vaga-a', { GABARITO_ESTADO_DIR: cen.estado }, () => ({
      token, nome: 'GM-99 validação', entrega: 'GM-99', em: Date.now(), prazo: Date.now() + 600000, tentativas: 1, ids: [],
      regente: { sessao: 'regente-1', pid: process.pid, inicio: comPathReal(() => V.inicioDoProcesso(process.pid)), entrega: 'GM-99', repo: cen.base, conta: cen.base },
    }));
    assert.equal(r.ok && r.mudou, true);
    return token;
  };
  cen.dona = (token, S) => {
    const r = comPathReal(() => V.tomarOuRenovarPosse({ env: cen.env(token), sessao: 'dona1111-aaaa', origem: 'startup', pid: S.pid }));
    assert.equal(r.posse, 'minha', JSON.stringify(r));
  };
  cen.limpar = async () => { for (const s of cen.sessoes) { try { process.kill(s.pid, 'SIGKILL'); } catch { /* já saiu */ } } await Promise.all(cen.sessoes.map((s) => s.saiu)); };
  return cen;
}

async function casoVaga(fn) {
  const cen = cenarioVaga();
  try { await fn(cen); } finally { await cen.limpar(); }
}

async function rodarHook(S, cen, token, [arq, comando, args], amb, { scripts = join(GATES, 'scripts') } = {}) {
  const r = await S.exec({
    args: [join(scripts, `${arq}.mjs`)], cwd: amb.dir, env: cen.env(token),
    input: JSON.stringify({ session_id: 'S-dono', cwd: amb.dir, hook_event_name: 'UserPromptExpansion', command_name: `gabarito-mestre:${comando}`, command_args: args, command_source: 'plugin' }),
  });
  assert.equal(r.rc, 0, r.err);
  return r.out.trim() === '' ? null : JSON.parse(r.out);
}
/** A cópia do `dist` carrega, mas `podeTrabalhar` lança: o que a posse não consegue ler nunca libera. */
function quebrarPodeTrabalhar(arq) {
  const fonte = readFileSync(arq, 'utf8');
  const re = /export function podeTrabalhar\([^)]*\)\s*\{/;
  assert.equal(fonte.match(re)?.length, 1, 'âncora única no dist');
  writeFileSync(arq, fonte.replace(re, (m) => `${m}\n    throw new Error('quebrado');`));
}
const POSSE_NEGADA = /sessão de vaga sem posse/;

test('hook-do-dono-nega-copia: nos 5 hooks, a cópia, a sessão sem posse e a posse ilegível recebem block e o diário fica com os mesmos bytes', async () => {
  await casoVaga(async (cen) => {
    const token = cen.reservar();
    const D = cen.claude('claude-dona');
    const C = cen.claude('claude-copia');
    const amb = repo({ semear: ATE_O_TETO('T1') });
    const antes = amb.bytes();
    const quando = {
      'sem posse': () => {},
      copia: () => cen.dona(token, D),
      'posse ilegível': () => { for (const n of readdirSync(cen.estado)) if (/\.posse\./.test(n)) writeFileSync(join(cen.estado, n), '{não é json'); },
    };
    for (const [nome, prepara] of Object.entries(quando)) {
      prepara();
      for (const h of HOOKS_DO_DONO) {
        const j = await rodarHook(C, cen, token, h, amb);
        assert.equal(j?.decision, 'block', `${nome}/${h[0]}: ${JSON.stringify(j)}`);
        assert.match(String(j.reason), POSSE_NEGADA, `${nome}/${h[0]}`);
        assert.doesNotMatch(String(j.reason), new RegExp(token), `${nome}/${h[0]}: o token nunca aparece`);
        assert.deepEqual(amb.bytes(), antes, `${nome}/${h[0]}: diário intacto`);
      }
    }
    assert.equal(donos(amb).length, 0);
  });
});

test('hook-do-dono-na-dona-grava: a dona passa pela posse nos 5 hooks e o liberar grava 1 evento dono', async () => {
  await casoVaga(async (cen) => {
    const token = cen.reservar();
    const D = cen.claude('claude-dona');
    cen.dona(token, D);
    const amb = repo({ semear: ATE_O_TETO('T1') });
    for (const h of HOOKS_DO_DONO.slice(0, 4)) {
      const j = await rodarHook(D, cen, token, h, amb);
      assert.doesNotMatch(String(j?.reason ?? ''), POSSE_NEGADA, `${h[0]}: a dona não é recusada por posse`);
      // a recusa que sobra (se houver) é a da regra de antes: a mesma entrada sem token dá a mesma saída
      assert.deepEqual(j, await rodarHook(cen.claude(`claude-sem-${h[0]}`), cen, undefined, h, amb), `${h[0]}: a dona e a sessão sem token dão a mesma saída`);
    }
    const j = await rodarHook(D, cen, token, HOOKS_DO_DONO[4], amb);
    assert.notEqual(j?.decision, 'block', JSON.stringify(j));
    assert.equal(donos(amb).length, 1, 'a dona grava');
  });
});

test('sem-token-igual: sem GABARITO_VAGA_TOKEN (ausente, vazio ou só de espaços) os 5 hooks seguem a regra de antes, mesmo com `podeTrabalhar` que lança', async () => {
  await casoVaga(async (cen) => {
    const S = cen.claude('claude-solta');
    const scripts = join(cen.base, 'copia', 'scripts');
    cpSync(join(GATES, 'scripts'), scripts, { recursive: true });
    cpSync(join(GATES, 'lib'), join(cen.base, 'copia', 'lib'), { recursive: true });
    cpSync(join(GATES, 'dist'), join(cen.base, 'copia', 'dist'), { recursive: true });
    quebrarPodeTrabalhar(join(cen.base, 'copia', 'dist', 'vaga.js'));
    for (const token of [undefined, '', '   ']) {
      const amb = repo({ semear: ATE_O_TETO('T1') });
      for (const h of HOOKS_DO_DONO.slice(0, 4)) {
        const j = await rodarHook(S, cen, token, h, amb, { scripts });
        assert.doesNotMatch(String(j?.reason ?? ''), POSSE_NEGADA, `${h[0]} (token ${JSON.stringify(token)}): sem token a posse não é consultada`);
      }
      const j = await rodarHook(S, cen, token, HOOKS_DO_DONO[4], amb, { scripts });
      assert.notEqual(j?.decision, 'block', `token ${JSON.stringify(token)}: ${JSON.stringify(j)}`);
      assert.equal(donos(amb).length, 1, `token ${JSON.stringify(token)}: o liberar grava como antes`);
    }
  });
});

test('vaga-que-lanca-com-token: block nos 5 hooks e nada gravado', async () => {
  await casoVaga(async (cen) => {
    const token = cen.reservar();
    const S = cen.claude('claude-dona');
    cen.dona(token, S);
    const scripts = join(cen.base, 'copia', 'scripts');
    cpSync(join(GATES, 'scripts'), scripts, { recursive: true });
    cpSync(join(GATES, 'lib'), join(cen.base, 'copia', 'lib'), { recursive: true });
    cpSync(join(GATES, 'dist'), join(cen.base, 'copia', 'dist'), { recursive: true });
    quebrarPodeTrabalhar(join(cen.base, 'copia', 'dist', 'vaga.js'));
    const amb = repo({ semear: ATE_O_TETO('T1') });
    const antes = amb.bytes();
    for (const h of HOOKS_DO_DONO) {
      const j = await rodarHook(S, cen, token, h, amb, { scripts });
      assert.equal(j?.decision, 'block', `${h[0]}: ${JSON.stringify(j)}`);
      assert.match(String(j.reason), POSSE_NEGADA, h[0]);
      assert.deepEqual(amb.bytes(), antes, `${h[0]}: diário intacto`);
    }
  });
});

test('vaga-que-nao-carrega-com-token: sem dist/vaga.js na cópia, os 5 hooks dão block, rc 0 e o diário com os mesmos bytes', async () => {
  await casoVaga(async (cen) => {
    const token = cen.reservar();
    const S = cen.claude('claude-dona');
    cen.dona(token, S);
    const scripts = join(cen.base, 'copia', 'scripts');
    cpSync(join(GATES, 'scripts'), scripts, { recursive: true });
    cpSync(join(GATES, 'lib'), join(cen.base, 'copia', 'lib'), { recursive: true });
    cpSync(join(GATES, 'dist'), join(cen.base, 'copia', 'dist'), { recursive: true });
    rmSync(join(cen.base, 'copia', 'dist', 'vaga.js'));
    const amb = repo({ semear: ATE_O_TETO('T1') });
    const antes = amb.bytes();
    for (const h of HOOKS_DO_DONO) {
      const j = await rodarHook(S, cen, token, h, amb, { scripts });
      assert.equal(j?.decision, 'block', `${h[0]}: ${JSON.stringify(j)}`);
      assert.match(String(j.reason), POSSE_NEGADA, h[0]);
      assert.deepEqual(amb.bytes(), antes, `${h[0]}: diário intacto`);
    }
  });
});

// ── GM-32 T39 (REQ-DNO-1): a dona ilegível; o dono confirma pelo /liberar ─────────────────────────────────────────────────────────────────────
// A dona gravada com `pid` nulo, e a sessão do dono (`S-dono`) não é ela (`S-antiga`). `decidir` é o hook real, com a leitura do `-p` injetada (`sessaoP`); os 3 testes do fim
// sobem o hook por um processo `claude` de verdade e leem o `ps` de verdade.
const ANTIGA = { sessao: 'S-antiga', pid: null, inicio: null, config: 'a'.repeat(12) };
const GRAVADA = { sessao: 'S-antiga', pid: 4242, inicio: 'Mon Jan  1 00:00:00 2024', config: 'a'.repeat(12) };
const ILEGIVEL = (dono = ANTIGA) => ({
  implementando: { eventos: [['task.iniciada', { task: 'T1', papel: 'implementador', dono }]], estado: 'pendente', papel: 'implementador' },
  em_revisao: { eventos: [...IMPL('T1'), ['task.iniciada', { task: 'T1', papel: 'revisor', dono }]], estado: 'concluida', papel: 'revisor' },
  corrigindo: { eventos: [...IMPL('T1'), REPROVA('T1', 1), ['task.iniciada', { task: 'T1', papel: 'correcao', dono }]], estado: 'reprovada', papel: 'correcao' },
});
const INTERATIVA = { p: false };
const liberarComo = (amb, sessaoP, extra = {}) => decidir(JSON.stringify(stdinTui(amb.dir, extra)), amb.dir, { sessaoP });
const itensDaDona = (amb) => loop(amb.dir, 'fila', 'listar').j.itens.filter((i) => i.tipo === 'dona_ilegivel');
const semDonoNovo = (amb) => assert.equal(donos(amb).length, 0, 'nenhum task.reaberta do dono');
const recusado = (r, erro) => {
  assert.equal(r?.decision, 'block', JSON.stringify(r));
  assert.match(String(r.reason), new RegExp(erro));
};
const estadoDaTaskNoDiario = (amb, task = 'T1') => {
  const o = ordenar(amb.eventos());
  return estadoDe(o.eventos.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && e.dados?.task === task));
};

for (const [estado, c] of Object.entries(ILEGIVEL())) {
  test(`liberar-ilegivel-volta-ao-destino (P9, T39l): ${estado} com a dona sem processo ⇒ 1 task.reaberta dono, a task vai a ${c.estado} (rodada mantida), o item some da fila e o proxima real despacha ${c.papel}`, async () => {
    const amb = repo({ semear: c.eventos });
    const antes = estadoDaTaskNoDiario(amb);
    assert.equal(antes.estado, estado);
    assert.equal(itensDaDona(amb).length, 1, 'antes do /liberar o item está na fila');
    const r = await liberarComo(amb, INTERATIVA);
    assert.notEqual(r?.decision, 'block', JSON.stringify(r));
    assert.equal(donos(amb).length, 1);
    assert.deepEqual(donos(amb)[0].dados, { task: 'T1', origem: 'dono' });
    assert.equal(donos(amb)[0].sessao, 'S-dono');
    const depois = estadoDaTaskNoDiario(amb);
    assert.equal(depois.estado, c.estado);
    assert.equal(depois.rodada, c.estado === 'pendente' ? 0 : antes.rodada, 'rodada mantida fora de pendente');
    assert.match(String(r.systemMessage), new RegExp(`volta a ${c.estado}`));
    assert.match(String(r.systemMessage), /rodada mantida/);
    assert.equal(itensDaDona(amb).length, 0, 'item-some-depois-de-liberar: o item sai da fila pelo CLI real');
    const p = loop(amb.dir, 'proxima', '--vivos', '0').j.acao;
    assert.equal(p.tipo, 'despachar', JSON.stringify(p));
    assert.deepEqual(p.itens.map((i) => [i.task, i.papel]), [['T1', c.papel]]);
    assert.deepEqual(amb.eventos().filter((e) => e.tipo === 'loop.parar'), [], 'item-nao-para-o-loop: nada de loop.parar');
  });
}

test('resposta-manda-encerrar (T39d): a mensagem diz que a dona não tinha processo legível, cita a sessão antiga e manda encerrá-la e aos agentes dela', async () => {
  const amb = repo({ semear: ILEGIVEL().implementando.eventos });
  const r = await liberarComo(amb, INTERATIVA);
  const m = String(r.systemMessage);
  assert.match(m, /T1/);
  assert.match(m, /não tinha processo legível/);
  assert.match(m, /Encerre a sessão antiga \(S-antiga\)/);
  assert.match(m, /e os agentes dela/);
  assert.match(m, /agente atrasado pode gravar por cima/);
  assert.doesNotMatch(m, /rodada 0\.|do teto de rodadas/);
});

test('liberar-so-com-pid-nulo (T39a): dona com pid gravado, sem dona e task fora de voo recusam; só o pid nulo libera', async () => {
  const casos = {
    'pid gravado': [[['task.iniciada', { task: 'T1', papel: 'implementador', dono: GRAVADA }]], /nao_orfa/],
    'sem dona': [[['task.iniciada', { task: 'T1', papel: 'implementador' }]], /nao_orfa/],
    pendente: [[], /nao_esta_no_teto/],
  };
  for (const [nome, [eventos, erro]] of Object.entries(casos)) {
    const amb = repo({ semear: eventos });
    const antes = amb.bytes();
    recusado(await liberarComo(amb, INTERATIVA), erro);
    assert.deepEqual(amb.bytes(), antes, `${nome}: diário intacto`);
    semDonoNovo(amb);
  }
  const amb = repo({ semear: ILEGIVEL().implementando.eventos });
  assert.notEqual((await liberarComo(amb, INTERATIVA))?.decision, 'block');
  assert.equal(donos(amb).length, 1);
});

test('liberar-pela-propria-dona-segue-a-regra-de-antes: a sessão da dona sem a retomada gasta não usa o caso novo (nao_orfa)', async () => {
  const amb = repo({ semear: ILEGIVEL({ ...ANTIGA, sessao: 'S-dono' }).implementando.eventos });
  const antes = amb.bytes();
  recusado(await liberarComo(amb, INTERATIVA), 'nao_orfa');
  assert.deepEqual(amb.bytes(), antes);
});

test('liberar-recusa-pid-gravado (T39b, 2 casos): a dona com pid gravado e processo vivo recusa dono_vivo; com o ps que não se lê, dona_ilegivel; as duas citam a sessão dela para o --resume', async () => {
  await casoVaga(async (cen) => {
    const S = cen.claude('claude-antiga');
    const inicio = comPathReal(() => V.inicioDoProcesso(S.pid));
    assert.match(String(inicio), /^[A-Z][a-z]{2} /, 'a fixture leu o início do processo vivo');
    const viva = { sessao: 'S-antiga', pid: S.pid, inicio, config: 'a'.repeat(12) };
    const orfa = (dono) => [['task.iniciada', { task: 'T1', papel: 'implementador', dono }], ['task.reaberta', { task: 'T1', origem: 'retomada' }], ['task.iniciada', { task: 'T1', papel: 'implementador', dono }]];
    // 1: viva e legível
    {
      const amb = repo({ semear: orfa(viva) });
      const antes = amb.bytes();
      const PATH = process.env.PATH;
      process.env.PATH = PATH_REAL;
      let r;
      try { r = await liberarComo(amb, INTERATIVA); } finally { process.env.PATH = PATH; }
      recusado(r, 'dono_vivo');
      assert.match(String(r.reason), /claude --resume S-antiga/);
      assert.deepEqual(amb.bytes(), antes);
      semDonoNovo(amb);
    }
    // 2: o processo gravado, mas o ps não se lê agora: conta como viva, e liberar recusa (nunca passa por ilegível)
    {
      const amb = repo({ semear: orfa(viva) });
      const antes = amb.bytes();
      const PATH = process.env.PATH;
      process.env.PATH = `${join(GATES, 'test', 'fixtures', 'gm27', 'ps-ilegivel')}:${PATH_REAL}`;
      let r;
      try { r = await liberarComo(amb, INTERATIVA); } finally { process.env.PATH = PATH; }
      recusado(r, 'dona_ilegivel');
      assert.match(String(r.reason), /claude --resume S-antiga/);
      assert.deepEqual(amb.bytes(), antes);
      semDonoNovo(amb);
    }
  });
});

test('liberar-subagent-recusado: agent_id presente recusa o caso da dona ilegível, e nada é gravado', async () => {
  const amb = repo({ semear: ILEGIVEL().implementando.eventos });
  const antes = amb.bytes();
  recusado(await liberarComo(amb, INTERATIVA, { agent_id: 'sub-1' }), 'subagent');
  assert.deepEqual(amb.bytes(), antes);
  semDonoNovo(amb);
});

test('liberar-ilegivel-recusa-p (T39j): sessão `-p` recusa sessao_p, manda digitar num terminal e não grava; o teto e a órfã seguem como hoje', async () => {
  const amb = repo({ semear: ILEGIVEL().implementando.eventos });
  const antes = amb.bytes();
  const r = await liberarComo(amb, { p: true });
  recusado(r, 'sessao_p');
  assert.match(String(r.reason), /terminal/);
  assert.deepEqual(amb.bytes(), antes);
  semDonoNovo(amb);
});

test('liberar-ilegivel-sem-leitura-recusa (T39k): sem o resultado do hook, com erro, malformado, que lança ou que devolve nada: sessao_nao_lida e 0 bytes', async () => {
  const leituras = {
    ausente: undefined,
    nula: null,
    erro: { erro: 'não consegui ler o argumento do processo claude' },
    vazia: {},
    'p texto': { p: 'false' },
    'p indefinido': { p: undefined },
    'p nulo': { p: null },
    texto: 'false',
    'thunk que lança': () => { throw new Error('ps estourou'); },
    'thunk sem nada': () => undefined,
    'thunk com erro': () => ({ erro: 'ps falhou' }),
  };
  for (const [nome, leitura] of Object.entries(leituras)) {
    const amb = repo({ semear: ILEGIVEL().implementando.eventos });
    const antes = amb.bytes();
    const r = await liberarComo(amb, leitura);
    recusado(r, 'sessao_nao_lida');
    assert.match(String(r.reason), /terminal/, nome);
    assert.deepEqual(amb.bytes(), antes, `${nome}: diário intacto`);
  }
  // o thunk que dá `{p:false}` (o hook com a leitura feita) libera
  const amb = repo({ semear: ILEGIVEL().implementando.eventos });
  assert.notEqual((await liberarComo(amb, () => INTERATIVA))?.decision, 'block');
  assert.equal(donos(amb).length, 1);
});

test('liberar-do-teto-em-p-igual: o teto e a órfã com a retomada gasta liberam como antes, com `-p`, sem a leitura e com erro', async () => {
  for (const leitura of [{ p: true }, undefined, { erro: 'x' }]) {
    const teto = repo({ semear: ATE_O_TETO('T1') });
    const r = await liberarComo(teto, leitura);
    assert.notEqual(r?.decision, 'block', JSON.stringify(r));
    assert.equal(donos(teto).length, 1, 'teto');
    assert.match(String(r.systemMessage), /do teto de rodadas/);
    const orfa = repo({ semear: ORFA.implementando.eventos });
    const o = await liberarComo(orfa, leitura);
    assert.notEqual(o?.decision, 'block', JSON.stringify(o));
    assert.equal(donos(orfa).length, 1, 'órfã');
    assert.match(String(o.systemMessage), /Se ainda há agente desta task vivo, pare-o/);
  }
});

test('liberar-orfa-com-dona-sem-processo: a órfã cuja dona não tem processo usa o caso do dono (confirmação e `-p` valem), e não o da órfã', async () => {
  const eventos = [['task.iniciada', { task: 'T1', papel: 'implementador', dono: ANTIGA }], ['task.reaberta', { task: 'T1', origem: 'retomada' }], ['task.iniciada', { task: 'T1', papel: 'implementador', dono: ANTIGA }]];
  const amb = repo({ semear: eventos });
  const antes = amb.bytes();
  recusado(await liberarComo(amb, { p: true }), 'sessao_p');
  recusado(await liberarComo(amb, undefined), 'sessao_nao_lida');
  assert.deepEqual(amb.bytes(), antes);
  const r = await liberarComo(amb, INTERATIVA);
  assert.notEqual(r?.decision, 'block', JSON.stringify(r));
  assert.match(String(r.systemMessage), /Encerre a sessão antiga/);
  assert.equal(estadoDaTaskNoDiario(amb).estado, 'pendente');
});

test('liberar-ilegivel-rele-antes-de-gravar: a dona mudou entre a leitura e a gravação ⇒ dona_mudou e nada é gravado por cima (3 jeitos: assumiu com processo gravado, assumiu sem processo em outra sessão do diário, a mesma dona recomeçou)', async () => {
  const jeitos = {
    'assumiu com processo gravado (a dona deixa de ser ilegível)': (amb) => amb.semear([['task.assumida', { task: 'T1', dono: GRAVADA, prova: 'processo_morto' }]], 'S-nova'),
    'assumiu sem processo, em outra sessão do diário (mesmo seq, outra sessao)': (amb) => amb.semear([['task.assumida', { task: 'T1', dono: { ...ANTIGA, sessao: 'S-outra' }, prova: 'processo_morto' }]], 'S-nova'),
    'a dona recomeçou o voo na mesma sessão do diário (outro seq)': (amb) => amb.semear([['task.reaberta', { task: 'T1', origem: 'retomada' }], ['task.iniciada', { task: 'T1', papel: 'implementador', dono: ANTIGA }]]),
  };
  for (const [nome, muda] of Object.entries(jeitos)) {
    const amb = repo({ semear: ILEGIVEL().implementando.eventos });
    const r = await liberarComo(amb, () => { muda(amb); return INTERATIVA; });
    recusado(r, 'dona_mudou');
    assert.equal(donos(amb).length, 0, `${nome}: nada do dono gravado por cima`);
  }
});

test('liberar-ilegivel-diario-ruim: diário ilegível ou que não ordena recusa e não grava; sem diário sem item', async () => {
  const torto = repo({ semear: ILEGIVEL().implementando.eventos });
  const arq = join(torto.entregas, readdirSync(torto.entregas).find((n) => n.startsWith('events.')));
  writeFileSync(arq, `${readFileSync(arq, 'utf8')}isto não é json\n`);
  const antes = torto.bytes();
  recusado(await liberarComo(torto, INTERATIVA), 'diario_ilegivel');
  assert.deepEqual(torto.bytes(), antes);
  const adiante = repo();
  adiante.semear(ILEGIVEL().implementando.eventos, 'loop', () => Date.parse('2099-01-01T00:00:00Z'));
  const bytes = adiante.bytes();
  recusado(await liberarComo(adiante, INTERATIVA), 'relogio_do_diario');
  assert.deepEqual(adiante.bytes(), bytes);
  semDonoNovo(adiante);
});

test('liberar-com-vaga-recusa (T39m): a ordem com --vaga (ou qualquer coisa depois da task) não confirma pelo dono; o hook aceita só <task>', async () => {
  for (const args of ['T1 --vaga', 'T1 --vaga reg-1', 'T1  --vaga', 'T1\t--vaga x', 'T1 T2', 'T1;', '--vaga T1', 'T1 --origem dono']) {
    const amb = repo({ semear: ILEGIVEL().implementando.eventos });
    const antes = amb.bytes();
    recusado(await liberarComo(amb, INTERATIVA, { command_args: args }), 'não é um id de task');
    assert.deepEqual(amb.bytes(), antes, JSON.stringify(args));
  }
});

test('cli-nao-confirma-pelo-dono (T39c): varre o ESPEC; nenhum comando com --origem aceita `dono`, na task com dona ilegível, e nada é gravado', () => {
  const amb = repo({ semear: ILEGIVEL().implementando.eventos });
  const antes = amb.bytes();
  const h = 'e'.repeat(64);
  const comOrigem = Object.entries(ESPEC_DO_CLI).filter(([, e]) => e.flags.includes('origem')).map(([nome]) => nome).sort();
  assert.deepEqual(comOrigem, ['adiar', 'cortar', 'emenda', 'liberar', 'reabrir'], 'comando novo com --origem entra aqui antes de entrar no CLI');
  const pedido = {
    reabrir: ['reabrir', 'T1', '--origem', 'dono'],
    adiar: ['adiar', 'T1', '--motivo', 'x', '--origem', 'dono', '--fonte', 'f'],
    cortar: ['cortar', 'T1', '--motivo', 'x', '--origem', 'dono', '--fonte', 'f'],
    liberar: ['liberar', 'T1', '--origem', 'dono', '--hash', h],
    emenda: ['emenda', 'propor', '--origem', 'dono', '--diff', 'd', '--fato', 'f', '--alternativa', 'a', '--evidencia', 'e', '--causa', 'tecnica', '--task', 'T1'],
  };
  for (const nome of comOrigem) {
    const r = loop(amb.dir, ...pedido[nome]);
    assert.equal(r.rc, 2, `${nome} --origem dono é uso (rc 2): ${r.out}`);
    assert.equal(r.j?.ok, false, nome);
    assert.equal(r.j?.erro, 'uso', nome);
    assert.deepEqual(amb.bytes(), antes, `${nome}: nada gravado`);
  }
  // o `liberar` da Sombra não solta a dona: a task em voo não está no teto, e a dona não é dela
  const s = loop(amb.dir, 'liberar', 'T1', '--origem', 'sombra', '--hash', h);
  assert.equal(s.j?.ok, false, s.out);
  assert.deepEqual(amb.bytes(), antes);
  semDonoNovo(amb);
});

// Os 3 testes pelo processo de verdade: o hook roda como filho de um `claude` (node com nome de claude) e lê o `ps` de verdade. Ambiente sem CLAUDE_CODE_SESSION_ID nem CLAUDE_PID
// (a fixture não os define): a leitura vem da cadeia de processos, nunca de uma variável.
test('hook-real-sessao-interativa-libera: filho de um claude sem -p ⇒ a leitura do ps diz interativa e o liberar grava', async () => {
  await casoVaga(async (cen) => {
    const S = cen.claude('claude-interativa');
    const amb = repo({ semear: ILEGIVEL().implementando.eventos });
    const j = await rodarHook(S, cen, undefined, ['liberar-teto', 'liberar', 'T1'], amb);
    assert.notEqual(j?.decision, 'block', JSON.stringify(j));
    assert.match(String(j.systemMessage), /Encerre a sessão antiga/);
    assert.equal(donos(amb).length, 1);
  });
});

test('hook-real-sessao-p-recusa: filho de um claude com -p ⇒ sessao_p e nada gravado', async () => {
  await casoVaga(async (cen) => {
    const S = cen.claude('claude-print', ['-p']);
    const amb = repo({ semear: ILEGIVEL().implementando.eventos });
    const antes = amb.bytes();
    const j = await rodarHook(S, cen, undefined, ['liberar-teto', 'liberar', 'T1'], amb);
    recusado(j, 'sessao_p');
    assert.deepEqual(amb.bytes(), antes);
  });
});

test('hook-real-ps-ilegivel-recusa: o ps que não se lê ⇒ sessao_nao_lida e nada gravado (o teto, no mesmo ambiente, libera)', async () => {
  await casoVaga(async (cen) => {
    const S = cen.claude('claude-sem-ps');
    const shim = join(GATES, 'test', 'fixtures', 'gm27', 'ps-ilegivel');
    const original = cen.env;
    cen.env = (token) => ({ ...original(token), PATH: `${shim}:${PATH_REAL}` });
    try {
      const amb = repo({ semear: ILEGIVEL().implementando.eventos });
      const antes = amb.bytes();
      const j = await rodarHook(S, cen, undefined, ['liberar-teto', 'liberar', 'T1'], amb);
      recusado(j, 'sessao_nao_lida');
      assert.deepEqual(amb.bytes(), antes);
      const teto = repo({ semear: ATE_O_TETO('T1') });
      const k = await rodarHook(S, cen, undefined, ['liberar-teto', 'liberar', 'T1'], teto);
      assert.notEqual(k?.decision, 'block', JSON.stringify(k));
      assert.equal(donos(teto).length, 1);
    } finally { cen.env = original; }
  });
});

// A leitura do `-p` que não existe ou que lança: o hook real (cópia de scripts, lib e dist, com o `lib/sessao-p.mjs` trocado) numa sessão interativa. O módulo que falta, o módulo que lança
// ao carregar e o módulo que carrega mas cuja função lança são 3 casos diferentes; nos 3 a dona sem processo legível NÃO se confirma (sessao_nao_lida, 0 bytes) e o teto, que não lê o `-p`, libera.
const SESSAO_P_QUEBRADA = {
  ausente: (arq) => rmSync(arq),
  'lanca-ao-carregar': (arq) => writeFileSync(arq, "throw new Error('quebrado ao carregar');\nexport function sessaoComP() { return { p: false }; }\n"),
  'funcao-lanca': (arq) => writeFileSync(arq, "export function sessaoComP() { throw new Error('quebrada ao chamar'); }\n"),
};
for (const [caso, quebrar] of Object.entries(SESSAO_P_QUEBRADA)) {
  test(`hook-real-sessao-p-quebrada-recusa (${caso}): lib/sessao-p.mjs ${caso} ⇒ sessao_nao_lida, nada gravado, e o teto no mesmo ambiente libera`, async () => {
    await casoVaga(async (cen) => {
      const S = cen.claude('claude-interativa');
      const scripts = join(cen.base, 'copia', 'scripts');
      cpSync(join(GATES, 'scripts'), scripts, { recursive: true });
      cpSync(join(GATES, 'lib'), join(cen.base, 'copia', 'lib'), { recursive: true });
      cpSync(join(GATES, 'dist'), join(cen.base, 'copia', 'dist'), { recursive: true });
      quebrar(join(cen.base, 'copia', 'lib', 'sessao-p.mjs'));
      const amb = repo({ semear: ILEGIVEL().implementando.eventos });
      const antes = amb.bytes();
      const j = await rodarHook(S, cen, undefined, ['liberar-teto', 'liberar', 'T1'], amb, { scripts });
      recusado(j, 'sessao_nao_lida');
      assert.deepEqual(amb.bytes(), antes);
      semDonoNovo(amb);
      const teto = repo({ semear: ATE_O_TETO('T1') });
      const k = await rodarHook(S, cen, undefined, ['liberar-teto', 'liberar', 'T1'], teto, { scripts });
      assert.notEqual(k?.decision, 'block', JSON.stringify(k));
      assert.equal(donos(teto).length, 1);
    });
  });
}
