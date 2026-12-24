/**
 * Testes do hook Stop do loop (E2 Task 8, REQ-LOOP-5). Cada teste sobe um repo git descartável e roda o
 * script de verdade, com stdin de hook. Nenhum limite absoluto de tempo.
 * Mutações: ver .superpowers/sdd/2026-11-03-e2-loop/task-8-mut.json.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, chmodSync, cpSync, statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, spawn, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { saidaParaAcao, textoTravaLonga } from '../scripts/stop-loop.mjs';
import { TIPOS_DE_PROGRESSO } from '../dist/loop.js';
import { append as anexar } from '../dist/diario.js';
import { stopPodeBloquear, chaveDaAcao } from '../dist/stop.js';
import { fecharPendenciasNoDiario } from './_adaptador-helpers.mjs';
import { textoBaseAlta, CONTEXTO_PADRAO } from '../dist/limite-contexto.js';
import { ambiente, planoDe, CONFIG_PADRAO, SCRIPT as LOOP, grava as gravaNoDiario, relogioDe, gravarContexto as gravarContextoAmb, gravarBase as gravarBaseAmb } from './_loop-cli-helpers.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const GATES = join(aqui, '..');
const SCRIPT = join(GATES, 'scripts', 'stop-loop.mjs');
const SEM_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;

const git = (cwd, ...args) =>
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });

/** Repo descartável na branch dada (branch não nascida: basta para `symbolic-ref`). */
function repo(branch = 'wt/GM-10-8') {
  const dir = mkdtempSync(join(tmpdir(), 'stop-'));
  git(dir, 'init', '-q', '-b', branch);
  return dir;
}

const PLANO = { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }] };
/** GM-27 T9: a dona que o `iniciar` grava; `S1` é a sessão dos Stops destes testes (sem ela a task em voo é `sem_dono`: o Stop pede `assumir`, não `retomar`). */
const DONO_S1 = { sessao: 'S1', pid: null, inicio: null, config: 'a'.repeat(12) };
const entregaDir = (raiz, id = 'GM-10') => join(raiz, '.harness', 'entregas', id);
const contadorDe = (raiz) => join(raiz, '.harness', 'stop-contador.json');

function plano(raiz, p = PLANO, id = 'GM-10') {
  mkdirSync(entregaDir(raiz, id), { recursive: true });
  writeFileSync(join(entregaDir(raiz, id), 'plano.json'), typeof p === 'string' ? p : JSON.stringify(p));
}

let relogio = Date.parse('2026-11-03T10:00:00Z');
const ev = (sessao, seq, tipo, dados = {}) => ({
  seq, ts: new Date((relogio += 1000)).toISOString(), autor: 'a', sessao, agente: 'orquestrador', tipo, dados, hash_anterior: null,
});
function diario(raiz, sessao, eventos, id = 'GM-10') {
  mkdirSync(entregaDir(raiz, id), { recursive: true });
  const arq = join(entregaDir(raiz, id), `events.${sessao}.jsonl`);
  const antes = existsSync(arq) ? readFileSync(arq, 'utf8') : '';
  writeFileSync(arq, antes + eventos.map((e) => JSON.stringify(e)).join('\n') + '\n');
}
/** Uma linha qualquer e válida, de tipo que NÃO é progresso (a guarda grava isso a cada tentativa barrada). */
let seqAvulso = 0;
const linhaAvulsa = (raiz, sessao = 'avulsa', id = 'GM-10') =>
  diario(raiz, sessao, [ev(sessao, ++seqAvulso, 'guarda.ask', { alvo: 'x' })], id);

/** Evento de progresso que não muda a ação pendente de T1: `ci.resultado` verde (`proximaAcao` o consome). */
const progresso = (raiz, sessao = 'prog', id = 'GM-10') =>
  diario(raiz, sessao, [ev(sessao, ++seqAvulso, 'ci.resultado', { verde: true })], id);

const TASK_APROVADA = (sessao = 's') => [
  ev(sessao, 1, 'task.iniciada', { task: 'T1', papel: 'implementador' }),
  ev(sessao, 2, 'task.concluida', { task: 'T1' }),
  ev(sessao, 3, 'review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }),
];

const env = (extra = {}) => {
  const limpo = { ...process.env };
  for (const k of Object.keys(limpo)) if (k.startsWith('GABARITO_') || k === 'CLAUDE_PROJECT_DIR') delete limpo[k];
  return { ...limpo, ...extra };
};

function stop(raiz, entrada = {}, opts = {}) {
  const input = opts.input !== undefined ? opts.input : JSON.stringify({ session_id: 'S1', cwd: raiz, background_tasks: [], ...entrada });
  const r = spawnSync(process.execPath, [opts.script ?? SCRIPT], {
    cwd: opts.cwd ?? raiz, input, encoding: 'utf8', env: env({ CLAUDE_PROJECT_DIR: raiz, ...(opts.env ?? {}) }),
  });
  let json = null;
  try { json = r.stdout.trim() === '' ? null : JSON.parse(r.stdout); } catch { /* fica null */ }
  return { rc: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

const mudo = (r) => {
  assert.equal(r.rc, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
};
const avisa = (r, re) => {
  assert.equal(r.rc, 0, r.stderr);
  assert.ok(r.json, `esperava JSON, veio: ${r.stdout}`);
  assert.equal(r.json.decision, undefined, 'aviso nunca é block');
  assert.match(r.json.systemMessage, re);
};
const bloqueia = (r, re) => {
  assert.equal(r.rc, 0, r.stderr);
  assert.ok(r.json, `esperava JSON, veio: ${r.stdout}`);
  assert.equal(r.json.decision, 'block');
  if (re) assert.match(r.json.reason, re);
};
const contador = (raiz) => JSON.parse(readFileSync(contadorDe(raiz), 'utf8'));
/** O contador sem a chave da ação já bloqueada (GM-23 S1): o resto da forma é o de sempre. */
const contadorSemAcao = (raiz) => { const { acao, ...resto } = contador(raiz); return resto; };
const linhasDoDiario = (raiz, id = 'GM-10') =>
  readdirSync(entregaDir(raiz, id)).filter((n) => /^events\..+\.jsonl$/.test(n))
    .flatMap((n) => readFileSync(join(entregaDir(raiz, id), n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));

// ------------------------------------------------------------------------------------- linha 1: stdin

test('stop-stdin-ausente-avisa', () => {
  const raiz = repo();
  plano(raiz);
  avisa(stop(raiz, {}, { input: '' }), /stdin/i);
});

test('stop-stdin-json-invalido-avisa', () => {
  const raiz = repo();
  plano(raiz);
  const r = stop(raiz, {}, { input: '{nao json' });
  avisa(r, /JSON/);
  assert.ok(!r.stdout.includes('nao json'), 'não repete o conteúdo recebido');
});

test('stop-stdin-nao-objeto-avisa', () => {
  const raiz = repo();
  avisa(stop(raiz, {}, { input: '[1,2]' }), /objeto/);
});

// ------------------------------------------------------------------------------------- linha 2: fora de loop

test('stop-sem-plano-sai', () => {
  const raiz = repo();
  mudo(stop(raiz));
  assert.equal(existsSync(contadorDe(raiz)), false, 'fora de loop não cria o contador');
  assert.equal(existsSync(join(raiz, '.harness')), false, 'fora de loop não cria nada em .harness');
});

test('stop-sem-card-sai', () => {
  const raiz = repo('main');
  plano(raiz);
  mudo(stop(raiz));
  assert.equal(existsSync(contadorDe(raiz)), false);
});

test('stop-branch-hotfix-acha-a-entrega (GM-15 hotfix): mesma regra do loop.mjs (idDaBranch), tipo hotfix incluso', () => {
  const raiz = repo('hotfix/GM-10-alpha2');
  plano(raiz);
  bloqueia(stop(raiz), /T1/);
});

test('stop-branch-wt-sem-numero: wt/GM-10-x acha a entrega GM-10 (a regra do loop.mjs não exige o índice)', () => {
  const raiz = repo('wt/GM-10-x');
  plano(raiz);
  bloqueia(stop(raiz), /T1/);
});

test('stop-head-destacado-sai', () => {
  const raiz = repo('main');
  git(raiz, 'commit', '-q', '--allow-empty', '-m', 'x');
  git(raiz, 'checkout', '-q', '--detach');
  plano(raiz);
  mudo(stop(raiz));
});

test('stop-fora-de-git-sai', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stop-nogit-'));
  mudo(stop(dir, { cwd: dir }));
});

test('stop-branch-feature-com-card-acha-a-entrega', () => {
  const raiz = repo('enabler/GM-10-loop-pouso');
  plano(raiz);
  bloqueia(stop(raiz), /T1/);
});

test('stop-branch-wt-com-card-acha-a-entrega', () => {
  const raiz = repo('wt/GM-10-8');
  plano(raiz);
  bloqueia(stop(raiz), /T1/);
});

test('stop-plano-de-outra-entrega-nao-vale', () => {
  const raiz = repo('wt/GM-10-8');
  plano(raiz, { ...PLANO, entrega: 'GM-11' }, 'GM-11');
  mudo(stop(raiz));
});

test('stop-cwd-do-stdin-resolve-a-raiz-sem-CLAUDE_PROJECT_DIR', () => {
  const raiz = repo();
  plano(raiz);
  const r = spawnSync(process.execPath, [SCRIPT], {
    cwd: tmpdir(), input: JSON.stringify({ session_id: 'S1', cwd: raiz, background_tasks: [] }), encoding: 'utf8', env: env(),
  });
  assert.equal(JSON.parse(r.stdout).decision, 'block');
});

// ------------------------------------------------------------------------------------- linha 3: plano inválido

test('stop-plano-corrompido-nao-bloqueia', () => {
  const raiz = repo();
  plano(raiz, '{ isto nao e json SEGREDO-NO-ARQUIVO');
  const r = stop(raiz);
  avisa(r, /plano/i);
  assert.ok(!r.stdout.includes('SEGREDO-NO-ARQUIVO'), 'não ecoa o conteúdo do arquivo');
});

test('stop-plano-invalido-nao-bloqueia', () => {
  const raiz = repo();
  plano(raiz, { entrega: 'GM-10', tasks: [{ id: 'a', deps: ['b'], arquivos: [] }, { id: 'b', deps: ['a'], arquivos: [] }] });
  avisa(stop(raiz), /ciclo/);
});

test('stop-plano-ilegivel-nao-bloqueia: plano.json é um diretório', () => {
  const raiz = repo();
  mkdirSync(join(entregaDir(raiz), 'plano.json'), { recursive: true });
  avisa(stop(raiz), /plano/i);
});

test('stop-plano-invalido-vence-agente-vivo: a linha 3 vem antes da 4', () => {
  const raiz = repo();
  plano(raiz, '{ruim');
  avisa(stop(raiz, { background_tasks: [{ type: 'subagent' }] }), /plano/i);
});

test('stop-plano-editado-no-meio-preserva-contador', () => {
  const raiz = repo();
  plano(raiz);
  bloqueia(stop(raiz));
  const antes = readFileSync(contadorDe(raiz), 'utf8');
  plano(raiz, '{quebrou');
  avisa(stop(raiz), /plano/i);
  assert.equal(readFileSync(contadorDe(raiz), 'utf8'), antes);
});

// ------------------------------------------------------------------------------------- linha 4: agente vivo

test('stop-agente-vivo-nao-bloqueia', () => {
  const raiz = repo();
  plano(raiz);
  mudo(stop(raiz, { background_tasks: [{ id: 'a', type: 'subagent', status: 'running' }] }));
  assert.equal(existsSync(contadorDe(raiz)), false, 'agente vivo não mexe no contador');
});

test('stop-shell-background-nao-conta', () => {
  const raiz = repo();
  plano(raiz);
  bloqueia(stop(raiz, { background_tasks: [{ id: 'sh', type: 'shell', status: 'running' }] }));
});

/** Forma medida pelo S5 (GM-15 T0b): shell de fundo do orquestrador no stdin do Stop. */
const shellDe = (description, extra = {}) => ({ id: 'sh1', type: 'shell', status: 'running', description, command: 'node loop.mjs x', ...extra });

test('stop-integrar-em-fundo-silencio (GM-15 STP-1): shell de fundo com "integrar" na description conta como vivo, igual ao subagent', () => {
  const raiz = repo();
  plano(raiz);
  mudo(stop(raiz, { background_tasks: [shellDe('integrar T3 em fundo')] }));
  assert.equal(existsSync(contadorDe(raiz)), false, 'trabalho vivo não mexe no contador');
});

test('stop-gate-task-em-fundo-silencio (GM-15 STP-1): shell de fundo com "gate-task" na description conta como vivo', () => {
  const raiz = repo();
  plano(raiz);
  mudo(stop(raiz, { background_tasks: [shellDe('gate-task T3 em fundo')] }));
});

test('stop-integrar-em-fundo-so-no-command: a description vem do modelo; o command com integrar também conta', () => {
  const raiz = repo();
  plano(raiz);
  mudo(stop(raiz, { background_tasks: [shellDe('rodando', { command: 'node plugins/x/loop.mjs integrar T3' })] }));
});

test('stop-outro-shell-nao-conta (GM-15 STP-1): shell de fundo sem integrar/gate-task segue sem contar (npm test, servidor, build)', () => {
  const raiz = repo();
  plano(raiz);
  // um repo por Stop: a 2ª vez da mesma ação sem progresso já é aviso (GM-23 S1), e aqui a pergunta é só se o shell conta
  for (const shell of [shellDe('rodar a suíte em fundo', { command: 'npm test' }), shellDe('subir servidor', { command: 'node server.mjs', status: 'running' })]) {
    const outro = repo();
    plano(outro);
    bloqueia(stop(outro, { background_tasks: [shell] }), /T1/);
  }
});

test('stop-integrar-em-fundo-encerrado-nao-conta: shell com integrar mas já completed/failed/killed não segura o Stop', () => {
  for (const status of ['completed', 'failed', 'killed']) {
    const raiz = repo();
    plano(raiz);
    bloqueia(stop(raiz, { background_tasks: [shellDe('integrar T3 em fundo', { status })] }), /T1/);
  }
});

test('stop-integrar-em-fundo-nao-fura-plano-invalido: a linha 3 (plano) vem antes do trabalho vivo', () => {
  const raiz = repo();
  plano(raiz, '{ nao e json');
  avisa(stop(raiz, { background_tasks: [shellDe('integrar T3 em fundo')] }), /plano/i);
});

test('stop-shell-e-agente-juntos: o agente conta', () => {
  const raiz = repo();
  plano(raiz);
  mudo(stop(raiz, { background_tasks: [{ type: 'shell' }, { type: 'subagent' }] }));
});

test('stop-background-tasks-ausente-ou-torto-nao-conta', () => {
  for (const background_tasks of [undefined, 'subagent', [null, 3, 'x']]) {
    const raiz = repo();
    plano(raiz);
    bloqueia(stop(raiz, { background_tasks }));
  }
});

// ------------------------------------------------------------------------------------- linha 5: PAUSAR

test('stop-pausado-sai', () => {
  const raiz = repo();
  plano(raiz);
  mkdirSync(join(raiz, '.harness'), { recursive: true });
  writeFileSync(join(raiz, '.harness', 'PAUSAR'), '');
  mudo(stop(raiz));
});

test('stop-pausado-no-checkout-principal-sai', () => {
  const principal = repo('main');
  git(principal, 'commit', '-q', '--allow-empty', '-m', 'x');
  const wt = join(mkdtempSync(join(tmpdir(), 'stop-wt-')), 'wt');
  const r = git(principal, 'worktree', 'add', '-q', '-b', 'wt/GM-10-2', wt);
  assert.equal(r.status, 0, r.stderr);
  plano(wt);
  bloqueia(stop(wt)); // sem PAUSAR: o loop vale
  mkdirSync(join(principal, '.harness'), { recursive: true });
  writeFileSync(join(principal, '.harness', 'PAUSAR'), '');
  mudo(stop(wt));
});

// ------------------------------------------------------------------------------------- linha 6: loop.parar

test('stop-parar-gravado-sai', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'S1', [ev('S1', 1, 'loop.parar', { motivo: 'teto_rodadas' })]);
  fecharPendenciasNoDiario(entregaDir(raiz), PLANO); // REQ-APR-2 muda a ordem: `loop.parar`/fechamento abre pendência e o Stop a avisa antes do silêncio
  mudo(stop(raiz));
});

test('stop-evento-depois-do-parar-religa', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'S1', [ev('S1', 1, 'loop.parar', { motivo: 'sem_progresso' })]);
  fecharPendenciasNoDiario(entregaDir(raiz), PLANO); // REQ-APR-2 muda a ordem: `loop.parar` sem os `stops` do Stop abre pendência `parar`
  mudo(stop(raiz));
  diario(raiz, 'humano', [ev('humano', 1, 'task.reaberta', { task: 'T1', origem: 'dono' })]);
  bloqueia(stop(raiz), /T1/);
});

test('stop-evento-que-nao-e-de-task-depois-do-parar-nao-religa', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'S1', [ev('S1', 1, 'loop.parar', { motivo: 'sem_progresso' })]);
  linhaAvulsa(raiz);
  fecharPendenciasNoDiario(entregaDir(raiz), PLANO); // REQ-APR-2 muda a ordem: `loop.parar`/fechamento abre pendência e o Stop a avisa antes do silêncio
  mudo(stop(raiz));
});

test('stop-evento-de-task-antes-do-parar-nao-religa', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'S1', [
    ev('S1', 1, 'task.iniciada', { task: 'T1', papel: 'implementador' }),
    ev('S1', 2, 'loop.parar', { motivo: 'nao_conseguiu' }),
  ]);
  fecharPendenciasNoDiario(entregaDir(raiz), PLANO); // REQ-APR-2 muda a ordem: `loop.parar`/fechamento abre pendência e o Stop a avisa antes do silêncio
  mudo(stop(raiz));
});

// ------------------------------------------------------------------------------------- linha 7: diário ilegível

test('stop-diario-com-linha-ilegivel-avisa', () => {
  const raiz = repo();
  plano(raiz);
  mkdirSync(entregaDir(raiz), { recursive: true });
  writeFileSync(join(entregaDir(raiz), 'events.S1.jsonl'), '{"seq":1,\n');
  const r = stop(raiz);
  avisa(r, /di[aá]rio/i);
  assert.equal(existsSync(contadorDe(raiz)), false);
});

test('stop-diario-ilegivel-nunca-vira-concluir: com tudo integrado e uma linha torta, avisa e não cala', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [...TASK_APROVADA(), ev('s', 4, 'task.integrada', { task: 'T1' })]);
  writeFileSync(join(entregaDir(raiz), 'events.torto.jsonl'), 'lixo\n');
  avisa(stop(raiz), /di[aá]rio/i);
});

test('stop-diario-arquivo-nao-legivel-avisa: events.*.jsonl é um diretório', () => {
  const raiz = repo();
  plano(raiz);
  mkdirSync(join(entregaDir(raiz), 'events.S1.jsonl'), { recursive: true });
  avisa(stop(raiz), /di[aá]rio/i);
});

test('stop-diario-com-evento-fora-do-contrato-avisa: task desconhecida ⇒ parar diario_invalido, sem gravar', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [ev('s', 1, 'task.iniciada', { task: 'T9', papel: 'implementador' })]);
  const antes = linhasDoDiario(raiz).length;
  avisa(stop(raiz), /diario_invalido/);
  assert.equal(linhasDoDiario(raiz).length, antes, 'parar de proximaAcao não grava');
});

test('stop-diario-ts-invalido-avisa', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [{ ...ev('s', 1, 'guarda.ask'), ts: 'ontem' }]);
  avisa(stop(raiz), /diario_invalido/);
});

// ------------------------------------------------------------------------------------- linha 8: ações

test('stop-concluir-sai', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [...TASK_APROVADA(), ev('s', 4, 'task.integrada', { task: 'T1' })]);
  fecharPendenciasNoDiario(entregaDir(raiz), PLANO); // REQ-APR-2 muda a ordem: `loop.parar`/fechamento abre pendência e o Stop a avisa antes do silêncio
  mudo(stop(raiz));
  assert.equal(existsSync(contadorDe(raiz)), false, 'concluir não grava contador');
});

test('stop-esperar-sai: a ação esperar é silêncio (função pura)', () => {
  assert.equal(saidaParaAcao({ tipo: 'esperar', motivo: 'agentes vivos' }, 'GM-10'), null);
});

test('stop-pousar-sai: o hook não pousa (função pura)', () => {
  assert.equal(saidaParaAcao({ tipo: 'pousar' }, 'GM-10'), null);
});

test('stop-retomar-avisa-com-reabra-a-task: a ação retomar manda reabrir a task travada, em aviso e nunca block (função pura, T12)', () => {
  const r = saidaParaAcao({ tipo: 'retomar', task: 'T3' }, 'GM-10');
  assert.equal(r?.decision, undefined, 'block prenderia o turno e o mod nunca reabriria no fim dele');
  assert.match(r.systemMessage, /reabra a task T3/);
  assert.match(r.systemMessage, /GM-10/);
  const torta = saidaParaAcao({ tipo: 'retomar', task: 'T3\n$(x)' }, 'GM-10');
  assert.doesNotMatch(torta.systemMessage, /[\n$`]/, 'id da task é sanitizado');
});

test('stop-retomar-deixa-o-turno-acabar: task em voo sem agente (1ª vez) ⇒ aviso em todo Stop, nenhum block, nada gravado, contador intocado', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [ev('s', 1, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: DONO_S1 })]);
  const antes = linhasDoDiario(raiz).length;
  for (let i = 0; i < 4; i += 1) avisa(stop(raiz), /reabra a task T1/);
  assert.equal(linhasDoDiario(raiz).length, antes);
  assert.equal(existsSync(contadorDe(raiz)), false);
});

test('stop-despachar-vazio-sai: sem itens não há o que mandar', () => {
  assert.equal(saidaParaAcao({ tipo: 'despachar', itens: [] }, 'GM-10'), null);
});

test('stop-parar-avisa-com-motivo-e-task-e-nao-grava', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [ev('s', 1, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: DONO_S1 }), ev('s', 2, 'task.reaberta', { task: 'T1', origem: 'retomada' }), ev('s', 3, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: DONO_S1 })]); // agente morreu 2x: a retomada única já foi usada (T12)
  const antes = linhasDoDiario(raiz).length;
  const r = stop(raiz);
  avisa(r, /nao_conseguiu/);
  assert.match(r.json.systemMessage, /T1/);
  assert.equal(linhasDoDiario(raiz).length, antes);
  assert.equal(existsSync(contadorDe(raiz)), false);
});

// GM-23 T5 (REQ-TETO-4, S17, MINOR 1 da Sombra; MT4-b: motivo sem entrada na tabela ⇒ cai): o Stop real diz que a regra de segurança barrou o agente, não que ele morreu
test('stop-parar-bloqueio-texto: task.bloqueada ⇒ aviso com a causa, a task e o comando do orquestrador; nunca o texto do agente morto; nada gravado, nenhum block', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [ev('s', 1, 'task.iniciada', { task: 'T1', papel: 'implementador' }), ev('s', 2, 'task.bloqueada', { task: 'T1', negacao: 'rm -rf $HOME; a guarda barrou' })]);
  const antes = linhasDoDiario(raiz).length;
  const r = stop(raiz);
  avisa(r, /bloqueio_guarda/);
  const m = r.json.systemMessage;
  assert.match(m, /regra de segurança barrou o agente/);
  assert.match(m, /não é agente morto/);
  assert.match(m, /task T1/);
  assert.match(m, /loop\.mjs iniciar T1 implementador --executor orquestrador --motivo <negacao>/);
  assert.doesNotMatch(m, /sem próxima ação e sem agente vivo|retome pelo comando do dono|rm -rf|\$HOME/, 'nem o texto do agente morto nem o texto da negação do diário');
  assert.notEqual(r.json.decision, 'block');
  assert.equal(linhasDoDiario(raiz).length, antes, 'o Stop não grava');
  // bloqueio-em-corrigindo-escala-ao-dono (emenda 8): em correção o Stop não oferece comando nem `--executor`: a decisão é do dono
  const outra = repo();
  plano(outra);
  diario(outra, 's', [ev('s', 1, 'task.iniciada', { task: 'T1', papel: 'implementador' }), ev('s', 2, 'task.concluida', { task: 'T1', sha: 'a'.repeat(40) }),
    ev('s', 3, 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 1, blocker: 0, major: 0 }), ev('s', 4, 'task.iniciada', { task: 'T1', papel: 'correcao' }), ev('s', 5, 'task.bloqueada', { task: 'T1', negacao: 'barrou' })]);
  const mc = stop(outra).json.systemMessage;
  assert.match(mc, /regra de segurança barrou o agente/);
  assert.match(mc, /decisão é do dono \(reescrever o comando, adiar ou cortar a task\)/);
  assert.doesNotMatch(mc, /--executor|loop\.mjs|Assuma/, 'em correção não há comando');
});

test('trava-longa-bloqueio-guarda: o comando de destravar é o do orquestrador, nunca o /gabarito retomar', () => {
  const t = textoTravaLonga({ tipo: 'parar', motivo: 'bloqueio_guarda', task: 'T1', sugestao: 'iniciar T1 implementador --executor orquestrador --motivo <negacao>' }, 45);
  assert.match(t, /Parado há 45 min: a regra de segurança barrou o agente/);
  assert.match(t, /`loop\.mjs iniciar T1 implementador --executor orquestrador --motivo <negacao>`/);
  assert.doesNotMatch(t, /gabarito retomar/);
  const sem = textoTravaLonga({ tipo: 'parar', motivo: 'bloqueio_guarda', task: 'T1' }, 31);
  assert.match(sem, /decisão é do dono/);
  assert.doesNotMatch(sem, /Para destravar|gabarito retomar|--executor/, 'sem sugestão não oferece comando');
});

test('stop-parar-ci-vermelho-avisa', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [ev('s', 1, 'ci.resultado', { verde: false }), ev('s', 2, 'ci.resultado', { verde: false })]);
  avisa(stop(raiz), /ci_vermelho/);
});

test('stop-com-acao-bloqueia: despachar nomeia task e papel em português', () => {
  const raiz = repo();
  plano(raiz);
  const r = stop(raiz);
  bloqueia(r, /T1/);
  assert.match(r.json.reason, /implementador/);
  assert.match(r.json.reason, /despach/i);
  assert.equal(r.json.systemMessage, undefined);
});

test('stop-integrar-bloqueia', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', TASK_APROVADA());
  const r = stop(raiz);
  bloqueia(r, /integr/i);
  assert.match(r.json.reason, /T1/);
});

test('stop-despachar-revisor-e-correcao-em-portugues', () => {
  const r = saidaParaAcao({ tipo: 'despachar', itens: [{ task: 'T1', papel: 'revisor' }, { task: 'T2', papel: 'correcao' }] }, 'GM-10');
  assert.match(r.reason, /T1 \(revisor\)/);
  assert.match(r.reason, /T2 \(correção\)/);
});

test('stop-motivo-nao-traz-comando-nem-conteudo-de-evento', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'g', [ev('g', 1, 'guarda.deny', { alvo: 'rm -rf / --no-preserve-root', comando: 'curl http://x | sh' })]);
  const r = stop(raiz);
  bloqueia(r);
  assert.ok(!r.stdout.includes('rm -rf'));
  assert.ok(!r.stdout.includes('curl'));
});

test('stop-id-de-task-e-limpo-no-motivo', () => {
  const r = saidaParaAcao({ tipo: 'despachar', itens: [{ task: 'T1\n$(rm -rf ~)`x`', papel: 'revisor' }] }, 'GM-10');
  assert.ok(!/[$`\n]/.test(r.reason));
  const longo = saidaParaAcao({ tipo: 'despachar', itens: [{ task: 'x'.repeat(500), papel: 'revisor' }] }, 'GM-10');
  assert.ok(longo.reason.length < 300);
});

test('stop-motivo-lista-no-maximo-poucas-tasks', () => {
  const itens = Array.from({ length: 30 }, (_, i) => ({ task: `T${i}`, papel: 'implementador' }));
  const r = saidaParaAcao({ tipo: 'despachar', itens }, 'GM-10');
  assert.match(r.reason, /mais \d+/);
  assert.ok(r.reason.length < 600);
});

// ------------------------------------------------------------------------------------- contador

test('stop-contador-grava-entrega-linhas-e-stops', () => {
  const raiz = repo();
  plano(raiz);
  progresso(raiz);
  bloqueia(stop(raiz));
  assert.deepEqual(contadorSemAcao(raiz), { entrega: 'GM-10', linhas: 1, stops: 0 });
  const bloqueada = contador(raiz).acao;
  assert.equal(typeof bloqueada, 'string', 'o block grava a chave da ação (S1)');
  avisa(stop(raiz), /já foi pedida/); // S1: o contador anda no aviso, e a chave da ação bloqueada fica
  assert.deepEqual(contador(raiz), { entrega: 'GM-10', linhas: 1, stops: 1, acao: bloqueada });
  assert.equal(readdirSync(join(raiz, '.harness')).filter((n) => n.endsWith('.tmp')).length, 0, 'sem temporário sobrando');
});

test('stop-3-sem-progresso-para: grava loop.parar, avisa e sai sem block', () => {
  const raiz = repo();
  plano(raiz);
  bloqueia(stop(raiz)); // linha de base
  avisa(stop(raiz), /já foi pedida/); // 1 sem linha nova (S1: a mesma ação só bloqueia 1 vez, o contador anda)
  avisa(stop(raiz), /já foi pedida/); // 2
  const antes = linhasDoDiario(raiz).length;
  const r = stop(raiz); // 3
  avisa(r, /Gravei loop\.parar/);
  assert.equal(r.json.decision, undefined);
  const depois = linhasDoDiario(raiz);
  assert.equal(depois.length, antes + 1);
  const parar = depois.find((e) => e.tipo === 'loop.parar');
  assert.equal(parar.dados.motivo, 'sem_progresso');
  assert.equal(parar.sessao, 'S1');
  assert.equal(parar.agente, 'orquestrador');
  mudo(stop(raiz)); // depois do parar: silêncio
});

test('stop-1-e-2-sem-progresso-so-avisam (S1, muda a asserção: antes bloqueavam)', () => {
  const raiz = repo();
  plano(raiz);
  bloqueia(stop(raiz));
  avisa(stop(raiz), /já foi pedida/);
  avisa(stop(raiz), /já foi pedida/);
  assert.equal(contador(raiz).stops, 2);
  assert.equal(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar').length, 0);
});

test('stop-linha-nova-zera', () => {
  const raiz = repo();
  plano(raiz);
  bloqueia(stop(raiz));
  avisa(stop(raiz), /já foi pedida/);
  avisa(stop(raiz), /já foi pedida/);
  assert.equal(contador(raiz).stops, 2);
  progresso(raiz);
  bloqueia(stop(raiz)); // sem o evento de progresso, este seria o 3º sem progresso e pararia; com ele, a ação volta a bloquear
  assert.equal(contador(raiz).stops, 0);
  avisa(stop(raiz), /já foi pedida/);
  avisa(stop(raiz), /já foi pedida/);
  assert.equal(contador(raiz).stops, 2);
});

test('stop-linha-nova-de-outra-entrega-nao-zera', () => {
  const raiz = repo();
  plano(raiz);
  bloqueia(stop(raiz));
  avisa(stop(raiz), /já foi pedida/);
  diario(raiz, 'outra', [ev('outra', 1, 'ci.resultado', { verde: true })], 'GM-99');
  avisa(stop(raiz), /já foi pedida/);
  assert.equal(contador(raiz).stops, 2);
});

test('stop-sessoes-multiplas-somam', () => {
  const raiz = repo();
  plano(raiz);
  const ci = (s, n) => ev(s, n, 'ci.resultado', { verde: true });
  diario(raiz, 'a', [ci('a', 1)]);
  diario(raiz, 'b', [ci('b', 1), ci('b', 2)]);
  bloqueia(stop(raiz));
  assert.equal(contador(raiz).linhas, 3);
  diario(raiz, 'c', [ev('c', 1, 'ci.resultado', { verde: true })]); // só a 3ª sessão cresceu
  bloqueia(stop(raiz));
  assert.deepEqual(contadorSemAcao(raiz), { entrega: 'GM-10', linhas: 4, stops: 0 });
});

test('stop-contador-de-outra-entrega-recomeca-sem-aviso', () => {
  const raiz = repo();
  plano(raiz);
  mkdirSync(join(raiz, '.harness'), { recursive: true });
  writeFileSync(contadorDe(raiz), JSON.stringify({ entrega: 'GM-77', linhas: 0, stops: 2 }));
  const r = stop(raiz);
  bloqueia(r);
  assert.equal(r.json.systemMessage, undefined);
  assert.deepEqual(contadorSemAcao(raiz), { entrega: 'GM-10', linhas: 0, stops: 0 });
});

for (const [nome, conteudo] of [
  ['json-torto', '{nao'],
  ['nao-objeto', '[1]'],
  ['stops-negativo', JSON.stringify({ entrega: 'GM-10', linhas: 0, stops: -1 })],
  ['linhas-texto', JSON.stringify({ entrega: 'GM-10', linhas: 'x', stops: 0 })],
  ['stops-fracao', JSON.stringify({ entrega: 'GM-10', linhas: 0, stops: 1.5 })],
]) {
  test(`stop-contador-corrompido-recomeca-com-aviso: ${nome}`, () => {
    const raiz = repo();
    plano(raiz);
    mkdirSync(join(raiz, '.harness'), { recursive: true });
    writeFileSync(contadorDe(raiz), conteudo);
    const r = stop(raiz);
    bloqueia(r, /T1/);
    assert.match(r.json.systemMessage, /contador/i);
    assert.deepEqual(contadorSemAcao(raiz), { entrega: 'GM-10', linhas: 0, stops: 0 });
  });
}

test('stop-contador-que-nao-grava-nao-bloqueia', { skip: SEM_ROOT }, () => {
  const raiz = repo();
  plano(raiz);
  mkdirSync(join(raiz, '.harness'), { recursive: true });
  chmodSync(join(raiz, '.harness'), 0o500);
  try {
    const r = stop(raiz);
    avisa(r, /contador/i);
  } finally {
    chmodSync(join(raiz, '.harness'), 0o700);
  }
});

test('stop-contador-ilegivel-por-ser-diretorio-nao-prende', () => {
  const raiz = repo();
  plano(raiz);
  mkdirSync(contadorDe(raiz), { recursive: true });
  avisa(stop(raiz), /contador/i);
});

test('stop-parar-que-nao-grava-nao-bloqueia', { skip: SEM_ROOT }, () => {
  const raiz = repo();
  plano(raiz);
  mkdirSync(join(raiz, '.harness'), { recursive: true });
  writeFileSync(contadorDe(raiz), JSON.stringify({ entrega: 'GM-10', linhas: 0, stops: 2 }));
  chmodSync(entregaDir(raiz), 0o500);
  try {
    const r = stop(raiz);
    avisa(r, /N[ÃA]O consegui gravar loop\.parar/);
  } finally {
    chmodSync(entregaDir(raiz), 0o700);
  }
});

test('stop-session-id-invalido-grava-parar-com-sessao-propria', () => {
  const raiz = repo();
  plano(raiz);
  mkdirSync(join(raiz, '.harness'), { recursive: true });
  writeFileSync(contadorDe(raiz), JSON.stringify({ entrega: 'GM-10', linhas: 0, stops: 2 }));
  avisa(stop(raiz, { session_id: '../../etc/x' }), /progresso/);
  const parar = linhasDoDiario(raiz).find((e) => e.tipo === 'loop.parar');
  assert.equal(parar.sessao, 'stop-loop');
  assert.ok(!existsSync(join(raiz, '.harness', 'etc')));
});

test('stop-dois-processos-nao-corrompem-o-contador', async () => {
  const raiz = repo();
  plano(raiz);
  const rodar = () => new Promise((ok) => {
    const p = spawn(process.execPath, [SCRIPT], { cwd: raiz, env: env({ CLAUDE_PROJECT_DIR: raiz }) });
    p.stdin.end(JSON.stringify({ session_id: 'S1', cwd: raiz, background_tasks: [] }));
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('close', (rc) => ok({ rc, out }));
  });
  const rs = await Promise.all(Array.from({ length: 8 }, rodar));
  for (const r of rs) assert.equal(r.rc, 0);
  const c = contador(raiz); // lança se o JSON estiver corrompido
  assert.equal(c.entrega, 'GM-10');
  assert.ok(Number.isInteger(c.stops) && c.stops >= 0);
});

// ------------------------------------------------------------------------------------- dist ausente

function copiaSemDist(removerTudo = true, manter = []) {
  const dest = mkdtempSync(join(tmpdir(), 'stop-copia-'));
  mkdirSync(join(dest, 'scripts'), { recursive: true });
  cpSync(SCRIPT, join(dest, 'scripts', 'stop-loop.mjs'));
  cpSync(join(GATES, 'lib'), join(dest, 'lib'), { recursive: true });
  // o Stop importa `temOnboarding` de cartao-sessao.mjs (fonte única do onboarding; emenda 29), que importa capacidade.mjs
  for (const n of ['cartao-sessao.mjs', 'capacidade.mjs']) cpSync(join(GATES, 'scripts', n), join(dest, 'scripts', n));
  if (!removerTudo || manter.length) {
    mkdirSync(join(dest, 'dist'), { recursive: true });
    for (const n of manter) cpSync(join(GATES, 'dist', n), join(dest, 'dist', n));
  }
  return join(dest, 'scripts', 'stop-loop.mjs');
}

test('stop-dist-plano-ausente-avisa-sem-excecao', () => {
  const raiz = repo();
  plano(raiz);
  const r = stop(raiz, {}, { script: copiaSemDist(true) });
  avisa(r, /dist\/plano\.js/);
  assert.equal(r.stderr, '');
});

test('stop-dist-loop-ausente-avisa-sem-excecao', () => {
  const raiz = repo();
  plano(raiz);
  const r = stop(raiz, {}, { script: copiaSemDist(false, ['plano.js', 'formas.js', 'painel-largura.js', 'diario.js']) });
  avisa(r, /dist\/loop\.js/);
  assert.equal(r.stderr, '');
});

test('stop-dist-stop-ausente-avisa-sem-excecao (GM-23 T1): sem dist/stop.js o Stop avisa a causa e nunca bloqueia', () => {
  const raiz = repo();
  plano(raiz);
  const r = stop(raiz, {}, { script: copiaSemDist(false, readdirSync(join(GATES, 'dist')).filter((n) => n !== 'stop.js')) });
  avisa(r, /dist\/stop\.js/);
  assert.equal(r.stderr, '');
});

test('stop-dist-diario-ausente-avisa-sem-excecao', () => {
  const raiz = repo();
  plano(raiz);
  const r = stop(raiz, {}, { script: copiaSemDist(false, ['plano.js', 'formas.js', 'painel-largura.js', 'emenda.js', 'loop.js', 'fila.js', 'pendencias.js']) });
  avisa(r, /dist\/diario\.js/);
  assert.equal(r.stderr, '');
});

test('stop-dist-ausente-fora-de-loop-continua-mudo', () => {
  const raiz = repo();
  mudo(stop(raiz, {}, { script: copiaSemDist(true) }));
});

// ------------------------------------------------------------------------------------- contrato

test('stop-saida-e-uma-unica-linha-json-e-rc-zero-sempre', () => {
  const raiz = repo();
  plano(raiz);
  const r = stop(raiz);
  assert.equal(r.rc, 0);
  assert.equal(r.stdout.trim().split('\n').length, 1);
});

// ------------------------------------------------------------------------------------- só progresso zera (REQ-LOOP-5, emenda)

test('stop-guarda-ask-nao-zera', () => {
  const raiz = repo();
  plano(raiz);
  bloqueia(stop(raiz));
  avisa(stop(raiz), /já foi pedida/);
  linhaAvulsa(raiz); // guarda.ask entre os Stops
  avisa(stop(raiz), /já foi pedida/);
  assert.equal(contador(raiz).stops, 2, 'guarda.ask não zera');
});

test('stop-custo-medicao-nao-zera', () => {
  const raiz = repo();
  plano(raiz);
  bloqueia(stop(raiz));
  avisa(stop(raiz), /já foi pedida/);
  diario(raiz, 'mod', [ev('mod', 1, 'custo.medicao', { tokens: 10 }), ev('mod', 2, 'guarda.heartbeat', {})]);
  avisa(stop(raiz), /já foi pedida/);
  assert.equal(contador(raiz).stops, 2, 'custo.medicao e heartbeat não zeram');
});

test('stop-evento-de-task-zera', () => {
  const raiz = repo();
  plano(raiz, { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }, { id: 'T2', deps: [], arquivos: ['b.ts'] }] });
  bloqueia(stop(raiz));
  avisa(stop(raiz), /já foi pedida/);
  avisa(stop(raiz), /já foi pedida/);
  assert.equal(contador(raiz).stops, 2);
  diario(raiz, 's', [ev('s', 1, 'task.iniciada', { task: 'T1', papel: 'implementador' })]);
  bloqueia(stop(raiz), /T2/);
  assert.equal(contador(raiz).stops, 0);
});

test('stop-linha-corrompida-nao-zera: nem derruba o hook', () => {
  const raiz = repo();
  plano(raiz);
  bloqueia(stop(raiz));
  avisa(stop(raiz), /já foi pedida/);
  const arq = join(entregaDir(raiz), 'events.torto.jsonl');
  writeFileSync(arq, '{"tipo":"ci.resultado","dados":{"verde":tr\n');
  const r = stop(raiz);
  avisa(r, /ilegível/);
  assert.equal(contador(raiz).stops, 1, 'contador intocado');
  writeFileSync(arq, '');
  avisa(stop(raiz), /já foi pedida/);
  assert.equal(contador(raiz).stops, 2, 'linha torta não virou progresso');
});

// GM-11 T6: o julgamento de emenda (descongela) também é progresso; a `emenda.proposta` não.
const LISTA_REQ_LOOP_5 = ['task.iniciada', 'task.concluida', 'review.veredito', 'task.integrada', 'task.reaberta', 'task.fora', 'task.bloqueada', 'ci.resultado', 'spec.emendada', 'emenda.rejeitada', 'aprendizado', 'aprendizado.nada'];

test('stop-lista-progresso-igual-loop: a lista única é a que proximaAcao consome (REQ-LOOP-5)', () => {
  const fonte = readFileSync(join(GATES, 'src', 'loop.ts'), 'utf8');
  const m = fonte.match(/const TIPOS_DE_TASK[^=]*=\s*\[([^\]]*)\]/);
  assert.ok(m, 'loop.ts perdeu TIPOS_DE_TASK');
  const deTask = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  assert.ok(/e\.tipo === 'ci\.resultado'/.test(fonte), 'loop.ts deixou de consumir ci.resultado');
  assert.deepEqual([...TIPOS_DE_PROGRESSO].sort(), [...deTask, 'ci.resultado', 'spec.emendada', 'emenda.rejeitada', 'aprendizado', 'aprendizado.nada'].sort());
  // tirar qualquer tipo da fonte reprova: a lista é a da spec, item a item
  assert.deepEqual([...TIPOS_DE_PROGRESSO].sort(), [...LISTA_REQ_LOOP_5].sort());
});

test('stop-e-mod-nao-tem-lista-propria: stop-loop.mjs e mod/gabarito.mjs não redeclaram os tipos', () => {
  for (const arq of [join(GATES, 'scripts', 'stop-loop.mjs'), join(GATES, '..', 'mod', 'gabarito.mjs')]) {
    const codigo = readFileSync(arq, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    // o mod grava `task.reaberta` de verdade; o que não pode existir é um array com 2+ tipos de evento
    assert.ok(!/\[[^\]]*'(task|review|ci)\.[a-z]+'[^\]]*,[^\]]*'(task|review|ci)\.[a-z]+'[^\]]*\]/.test(codigo), `${arq} declara lista própria de tipos`);
  }
});

test('stop-loop-sem-lista-de-progresso-avisa-sem-block: nunca conta com lista vazia', () => {
  const raiz = repo();
  plano(raiz);
  const script = copiaSemDist(false, ['plano.js', 'formas.js', 'emenda.js', 'diario.js', 'diario-puro.js', 'sombra.js', 'painel-largura.js', 'fila.js', 'pendencias.js', 'stop.js']);
  const dist = join(dirname(dirname(script)), 'dist');
  const js = readFileSync(join(GATES, 'dist', 'loop.js'), 'utf8').replace(/^export const TIPOS_DE_PROGRESSO\b.*$/m, '');
  assert.ok(!/export const TIPOS_DE_PROGRESSO/.test(js), 'preparo: export removido');
  writeFileSync(join(dist, 'loop.js'), js);
  const r = stop(raiz, {}, { script });
  avisa(r, /TIPOS_DE_PROGRESSO/);
  assert.equal(r.stderr, '');
  assert.equal(existsSync(join(raiz, '.harness', 'stop-contador.json')), false, 'não contou nada');
});

test('stop-8-stops-com-acao-barrada-termina-em-loop-parar', () => {
  const raiz = repo();
  plano(raiz);
  const saidas = [];
  for (let i = 0; i < 8; i++) {
    linhaAvulsa(raiz); // a guarda grava guarda.ask a cada tentativa barrada, entre os Stops
    saidas.push(stop(raiz));
  }
  assert.equal(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar').length, 1);
  assert.equal(saidas[0].json?.decision, 'block', 'S1: a ação bloqueia na 1ª vez');
  assert.ok(saidas.slice(1, 3).every((r) => r.json?.decision === undefined && /já foi pedida/.test(r.json?.systemMessage)), 'S1: o 2º e o 3º só avisam e o contador anda');
  assert.equal(saidas[3].json.decision, undefined, 'o 4º Stop (3 sem progresso) já para');
  assert.match(saidas[3].json.systemMessage, /Gravei loop\.parar/);
  for (const r of saidas.slice(4)) mudo(r);
});

// ------------------------------------------------------------------------------------- pouso pendente (REQ-LOOP-5, T18)

const marcadorDe = (raiz) => join(raiz, '.harness', 'pouso-pendente.json');
const gravaMarcador = (raiz, valor) => {
  mkdirSync(join(raiz, '.harness'), { recursive: true });
  writeFileSync(marcadorDe(raiz), typeof valor === 'string' ? valor : JSON.stringify(valor));
};
/** Repo com a ação pendente de sempre (T1 por despachar) e `linhas` eventos de progresso no diário. */
function comAcao(linhas = 1) {
  const raiz = repo();
  plano(raiz);
  for (let i = 0; i < linhas; i++) progresso(raiz);
  return raiz;
}

test('stop-marcador-valido-nao-bloqueia: apaga marcador e contador, avisa e deixa o turno acabar', () => {
  const raiz = comAcao(1);
  bloqueia(stop(raiz)); // grava o contador {linhas: 1, stops: 0}
  avisa(stop(raiz), /já foi pedida/);
  assert.equal(contador(raiz).stops, 1);
  gravaMarcador(raiz, { entrega: 'GM-10', linhas: 1 });
  const r = stop(raiz);
  avisa(r, /Loop: pouso pendente; se a sessão não retomar, digite uma mensagem/);
  assert.equal(r.json.reason, undefined);
  assert.equal(existsSync(marcadorDe(raiz)), false, 'marcador apagado');
  assert.equal(existsSync(contadorDe(raiz)), false, 'contador apagado');
});

test('stop-marcador-linhas-diferente-bloqueia: contagem de outro momento é ignorada e apagada', () => {
  const raiz = comAcao(2);
  gravaMarcador(raiz, { entrega: 'GM-10', linhas: 1 });
  const r = stop(raiz);
  bloqueia(r, /Loop da entrega GM-10 segue/);
  assert.equal(existsSync(marcadorDe(raiz)), false, 'marcador velho apagado');
  assert.equal(contador(raiz).linhas, 2);
});

test('stop-marcador-outra-entrega-bloqueia', () => {
  const raiz = comAcao(1);
  gravaMarcador(raiz, { entrega: 'GM-99', linhas: 1 });
  bloqueia(stop(raiz), /Loop da entrega GM-10 segue/);
  assert.equal(existsSync(marcadorDe(raiz)), false);
});

for (const [nome, conteudo, causa] of [
  ['json-torto', '{"entrega":"GM-10","linhas":', /pouso pendente.*não é JSON/],
  ['formato', JSON.stringify({ entrega: 'GM-10', linhas: 'um' }), /pouso pendente.*formato/],
]) {
  test(`stop-marcador-corrompido-avisa-e-bloqueia: ${nome}`, () => {
    const raiz = comAcao(1);
    gravaMarcador(raiz, conteudo);
    const r = stop(raiz);
    bloqueia(r, /Loop da entrega GM-10 segue/);
    assert.match(r.json.systemMessage, causa);
    assert.equal(existsSync(marcadorDe(raiz)), false, 'tentou apagar e conseguiu');
  });
}

test('stop-marcador-so-uma-vez: o 2º Stop bloqueia e o contador recomeça', () => {
  const raiz = comAcao(1);
  bloqueia(stop(raiz));
  avisa(stop(raiz), /já foi pedida/);
  assert.equal(contador(raiz).stops, 1);
  gravaMarcador(raiz, { entrega: 'GM-10', linhas: 1 });
  avisa(stop(raiz), /pouso pendente/);
  bloqueia(stop(raiz), /segue/); // o pouso é progresso: o contador (e a chave da ação bloqueada) recomeçam, então a ação bloqueia de novo
  assert.deepEqual(contadorSemAcao(raiz), { entrega: 'GM-10', linhas: 1, stops: 0 }, 'sem o contador zerado, este Stop seria o 2º, não o 1º');
});

test('stop-marcador-nao-apaga-bloqueia: marcador que não sai nunca silencia duas vezes', { skip: SEM_ROOT }, () => {
  const raiz = comAcao(1);
  // diretório no lugar do arquivo: leitura falha (EISDIR) e unlink também; o marcador "não apaga"
  mkdirSync(marcadorDe(raiz), { recursive: true });
  writeFileSync(join(marcadorDe(raiz), 'x'), '');
  const r1 = stop(raiz);
  bloqueia(r1, /segue/);
  const r2 = stop(raiz); // S1: a mesma ação sem progresso só avisa; o marcador que não sai nunca vira o aviso do pouso
  assert.equal(r2.json.decision, undefined);
  assert.match(r2.json.systemMessage, /já foi pedida/);
  assert.doesNotMatch(r2.json.systemMessage, /pouso pendente; se a sessão/);
});

test('stop-marcador-valido-que-nao-apaga-bloqueia: leu certo, não conseguiu apagar ⇒ regra normal', { skip: SEM_ROOT }, () => {
  const raiz = comAcao(1);
  gravaMarcador(raiz, { entrega: 'GM-10', linhas: 1 });
  chmodSync(join(raiz, '.harness'), 0o555); // lê o arquivo, mas não remove entrada do diretório
  try {
    const r = stop(raiz);
    // sem o marcador apagado, avisar de novo a cada Stop silenciaria o loop para sempre.
    // (.harness só-leitura também impede o contador de gravar, então a saída é o aviso do contador, nunca o do pouso.)
    assert.equal(existsSync(marcadorDe(raiz)), true);
    assert.doesNotMatch(r.json?.systemMessage ?? '', /pouso pendente; se a sessão/, `silenciou: ${r.stdout}`);
  } finally {
    chmodSync(join(raiz, '.harness'), 0o755);
  }
});

test('stop-sem-marcador-igual-hoje', () => {
  const raiz = comAcao(1);
  bloqueia(stop(raiz), /segue/);
  assert.deepEqual(contadorSemAcao(raiz), { entrega: 'GM-10', linhas: 1, stops: 0 });
  assert.equal(existsSync(marcadorDe(raiz)), false);
});

// ------------------------------------------------------------------------------------- costura mod × Stop (P9, T18)

/**
 * O MOD real (`mod/gabarito.mjs`) grava o marcador por um `$` que escreve em disco de verdade; o Stop real (processo) o lê.
 * Nada entre os dois é simulado: o que sai de `$.fs.write` é o que `stop-loop.mjs` abre. O `$` aqui é só a plataforma
 * (sessão, usage, ponte via processo real); os dois lados da costura são o código de produção.
 */
async function modGravaMarcador(raiz) {
  const { register } = await import(pathToFileURL(join(GATES, '..', 'mod', 'gabarito.mjs')).href);
  const handlers = {};
  register((nome, a, b) => { handlers[nome] = b ?? a; });
  const $ = {
    session: { root: async () => raiz, repo: async () => ({ root: raiz }), id: async () => 'sess-costura', usage: async () => ({ context: { percent: 60 } }) },
    plugin: { root: join(GATES, '..') },
    process: {
      run: async (argv, init = {}) => {
        const r = spawnSync(argv[0], argv.slice(1), { cwd: init.cwd, input: init.stdin, encoding: 'utf8' });
        return { exitCode: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
      },
    },
    fs: {
      exists: async (p) => existsSync(p),
      write: async (p, texto) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, texto); },
    },
    env: { get: async () => undefined },
    agent: { list: async () => [] },
    store: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    ui: { toast: async () => {}, log: () => {} },
    clock: { now: async () => Date.now(), after: () => {} },
  };
  await handlers['session.start']($, { isInteractive: true }, async () => undefined);
  return handlers['tool.call']($, { tool: 'Agent', subagent_type: 'gabarito-implementador' }, async () => ({ passou: true }));
}

test('costura-mod-grava-stop-le: o marcador que o mod grava é o que o Stop real lê, com a mesma contagem de linhas', async () => {
  const { append, ler } = await import(pathToFileURL(join(GATES, 'dist', 'diario.js')).href);
  const base = [
    ['task.iniciada', { task: 'T1', papel: 'implementador' }],
    ['task.concluida', { task: 'T1', sha: 'x' }],
    ['review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }],
    ['guarda.ask', { alvo: 'x' }], // não é progresso
    ['ci.resultado', { verde: true }],
    ['custo.medicao', { input_tokens: 1, output_tokens: 1, cache_creation: 0, cache_read: 0 }], // não é progresso
  ];
  // diário de verdade (cadeia de hash válida): o mod o lê pela ponte real, o Stop o lê do disco
  const montar = () => {
    const raiz = repo('wt/GM-10-8');
    plano(raiz, { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }, { id: 'T2', deps: [], arquivos: ['b.ts'] }] });
    for (const [tipo, dados] of base) {
      const r = append(entregaDir(raiz), 's0', { ts: new Date((relogio += 1000)).toISOString(), autor: 'a', sessao: 's0', agente: 'orquestrador', tipo, dados });
      assert.ok(r.ok, `append ${tipo}`);
    }
    return raiz;
  };
  const real = montar();
  const controle = montar(); // mesmo diário, sem mod: o contador do Stop diz quantas linhas ELE conta
  assert.equal(ler(entregaDir(real)).length, base.length);
  const r = await modGravaMarcador(real);
  assert.match(r.deny ?? '', /pouso pendente/);
  assert.ok(existsSync(marcadorDe(real)), 'o mod gravou o arquivo que o Stop abre');

  bloqueia(stop(controle));
  const esperado = contador(controle);
  assert.equal(esperado.linhas, 4);
  assert.deepEqual(JSON.parse(readFileSync(marcadorDe(real), 'utf8')), { entrega: esperado.entrega, linhas: esperado.linhas });

  const lido = stop(real);
  avisa(lido, /Loop: pouso pendente/);
  assert.equal(existsSync(marcadorDe(real)), false, 'o Stop consumiu o marcador do mod');
  assert.ok(lido.json.reason === undefined);
});

// ------------------------------------------------------------------------------------- GM-11 T13: esperar{emenda}

const DADOS_PROPOSTA = { diff: 'x', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica', arquivos: ['a.ts'] };
/** `n` propostas abertas (sessão fixa `emendas`, seq 1..n) com os REQs dados; T1 integrada, então a ação é `esperar{emenda}`. */
function emTudoIntegradoComPropostas(reqs, branch = 'wt/GM-10-8') {
  const raiz = repo(branch);
  plano(raiz);
  diario(raiz, 's', [...TASK_APROVADA(), ev('s', 4, 'task.integrada', { task: 'T1' })]);
  fecharPendenciasNoDiario(entregaDir(raiz), PLANO); // REQ-APR-2 muda a ordem: tudo integrado abre o fechamento antes do `esperar{emenda}`
  diario(raiz, 'emendas', reqs.map((req, i) => ev('emendas', i + 1, 'emenda.proposta', { req, ...DADOS_PROPOSTA })));
  return raiz;
}

test('esperar-emenda-stop-avisa: lista #seq REQ, orienta o comando e lê o texto inteiro', () => {
  const raiz = emTudoIntegradoComPropostas(['REQ-A-1', 'REQ-B-2']);
  const r = stop(raiz);
  avisa(r, /./);
  assert.equal(
    r.json.systemMessage,
    'Loop da entrega GM-10 espera julgamento de emenda: #1 REQ-A-1, #2 REQ-B-2. Julgue com /gabarito-mestre:emenda aprovar|rejeitar <seq>.',
  );
});

test('esperar-emenda-stop-avisa: acima de ITENS_NO_MOTIVO (6) lista 6 e diz "e mais <n>"', () => {
  const raiz = emTudoIntegradoComPropostas(Array.from({ length: 8 }, (_, i) => `REQ-A-${i + 1}`));
  const r = stop(raiz);
  avisa(r, /./);
  assert.equal(
    r.json.systemMessage,
    'Loop da entrega GM-10 espera julgamento de emenda: #1 REQ-A-1, #2 REQ-A-2, #3 REQ-A-3, #4 REQ-A-4, #5 REQ-A-5, #6 REQ-A-6 e mais 2. Julgue com /gabarito-mestre:emenda aprovar|rejeitar <seq>.',
  );
});

test('esperar-emenda-nao-bloqueia: sem decision/reason; saída pura também', () => {
  const puro = saidaParaAcao({ tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 4, req: 'REQ-A-1' }] }, 'GM-10');
  assert.deepEqual(Object.keys(puro), ['systemMessage']);
  assert.match(puro.systemMessage, /#4 REQ-A-1/);
  const r = stop(emTudoIntegradoComPropostas(['REQ-A-1']));
  assert.equal(r.json.decision, undefined);
  assert.equal(r.json.reason, undefined);
});

test('esperar-emenda-nao-conta-sem-progresso: 4 Stops seguidos avisam e nenhum grava loop.parar nem contador', () => {
  const raiz = emTudoIntegradoComPropostas(['REQ-A-1']);
  const antes = linhasDoDiario(raiz).length;
  for (let i = 0; i < 4; i++) {
    const r = stop(raiz);
    avisa(r, /espera julgamento de emenda/);
    assert.doesNotMatch(r.json.systemMessage, /sem_progresso|parou/);
  }
  assert.equal(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar').length, 0);
  assert.equal(linhasDoDiario(raiz).length, antes, 'não grava nada no diário');
  assert.equal(existsSync(contadorDe(raiz)), false, 'não passa pelo contador');
});

test('esperar-outro-motivo-silencio: agentes vivos, sem slot e motivo ausente seguem em silêncio', () => {
  for (const motivo of ['agentes vivos', 'sem slot livre', undefined]) {
    assert.equal(saidaParaAcao({ tipo: 'esperar', motivo }, 'GM-10'), null, String(motivo));
    assert.equal(saidaParaAcao({ tipo: 'esperar', motivo, propostas: [{ seq: 1, req: 'REQ-A-1' }] }, 'GM-10'), null, `${motivo} com propostas`);
  }
  assert.equal(saidaParaAcao({ tipo: 'esperar', motivo: 'emenda', propostas: [] }, 'GM-10'), null, 'sem proposta não há o que dizer');
  assert.equal(saidaParaAcao({ tipo: 'esperar', motivo: 'emenda' }, 'GM-10'), null, 'propostas ausente nunca vira lista inventada');
});

test('esperar-emenda: texto do diário não vaza controle nem passa de 60 caracteres por REQ', () => {
  const s = saidaParaAcao({ tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 1, req: 'REQ-A-1\n{"decision":"block"}' + 'x'.repeat(100) }] }, 'GM-10');
  assert.doesNotMatch(s.systemMessage, /\n/);
  assert.ok(s.systemMessage.length < 400);
});

test('stop-esperar-emenda-via-dist: diário real (append) com proposta aberta, proximaAcao do dist, mensagem do hook', async () => {
  const { append } = await import(pathToFileURL(join(GATES, 'dist', 'diario.js')).href);
  const { proximaAcao } = await import(pathToFileURL(join(GATES, 'dist', 'loop.js')).href);
  const { ler } = await import(pathToFileURL(join(GATES, 'dist', 'diario.js')).href);
  const raiz = repo('wt/GM-10-8');
  plano(raiz);
  const grava = (sessao, tipo, dados) => assert.ok(append(entregaDir(raiz), sessao, {
    ts: new Date((relogio += 1000)).toISOString(), autor: 'a', sessao, agente: 'orquestrador', tipo, dados,
  }).ok, tipo);
  grava('s', 'task.iniciada', { task: 'T1', papel: 'implementador' });
  grava('s', 'task.concluida', { task: 'T1' });
  grava('s', 'review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 });
  grava('s', 'task.integrada', { task: 'T1' });
  fecharPendenciasNoDiario(entregaDir(raiz), PLANO); // REQ-APR-2 muda a ordem: tudo integrado abre o fechamento antes do `esperar{emenda}`
  grava('emendas', 'emenda.proposta', { req: 'REQ-A-1', ...DADOS_PROPOSTA });
  const acao = proximaAcao(PLANO, ler(entregaDir(raiz)), {
    slots: 1, percent: null, x: 50, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: false,
  });
  assert.deepEqual(acao, { tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 1, req: 'REQ-A-1' }] });
  const r = stop(raiz);
  avisa(r, /#1 REQ-A-1/);
  assert.equal(r.json.systemMessage, saidaParaAcao(acao, 'GM-10').systemMessage, 'o hook diz o que a função pura diz da ação real');
});

// ------------------------------------------------------------------------------------- T7b: aprendizado pendente (REQ-APR-2)

const aprenderDe = (raiz) => join(raiz, '.harness', 'stop-aprender.json');
const estadoAprender = (raiz) => JSON.parse(readFileSync(aprenderDe(raiz), 'utf8'));
const REVIEW_MAJOR = (sessao = 's', seq = 3, task = 'T1') => ev(sessao, seq, 'review.veredito', { task, veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 });
const INICIO_T1 = (sessao = 's') => [
  ev(sessao, 1, 'task.iniciada', { task: 'T1', papel: 'implementador' }),
  ev(sessao, 2, 'task.concluida', { task: 'T1' }),
];
/** Entrega com 1 pendência de review aberta (`s:3`). */
function comPendenciaReview(raiz) {
  plano(raiz);
  diario(raiz, 's', [...INICIO_T1(), REVIEW_MAJOR()]);
}
const COMANDO = /loop\.mjs aprendizado <E\|A> D .*--eventos <sessao:seq>.*--fonte <arquivo> --numero <n>.*loop\.mjs aprendizado <E\|A> M .*loop\.mjs aprendizado nada --gatilho <sessao:seq> --motivo <t>/;

test('dois-stops-block-depois-aviso: o 1º Stop bloqueia com o comando, o 2º só avisa, e o estado guarda a chave', () => {
  const raiz = repo();
  comPendenciaReview(raiz);
  const r1 = stop(raiz);
  bloqueia(r1, /^Loop da entrega GM-10 tem aprendizado pendente: review s:3\. Feche com /);
  assert.match(r1.json.reason, COMANDO);
  assert.equal(r1.json.systemMessage, undefined, 'estado ausente não é corrompido');
  assert.deepEqual(estadoAprender(raiz), { entrega: 'GM-10', avisados: ['s:3'] });
  const r2 = stop(raiz);
  avisa(r2, /aprendizado pendente: review s:3/);
  assert.match(r2.json.systemMessage, COMANDO);
  assert.deepEqual(estadoAprender(raiz), { entrega: 'GM-10', avisados: ['s:3'] });
  const r3 = stop(raiz);
  avisa(r3, /review s:3/);
});

test('aprender-apos-loop-parar-ainda-block: loop.parar do mod abre pendência e o Stop ainda bloqueia uma vez', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [...INICIO_T1(), REVIEW_MAJOR()]);
  diario(raiz, 'mod', [ev('mod', 1, 'loop.parar', { motivo: 'teto_rodadas', task: 'T1' })]);
  const r1 = stop(raiz);
  bloqueia(r1, /aprendizado pendente: .*parar mod:1/);
  assert.match(r1.json.reason, /review s:3/);
  avisa(stop(raiz), /parar mod:1/);
});

// GM-14 T27 (FIEL-2 b): `proximaAcao` já não trava despacho por `dono`; o Stop segue cobrando (1 block por gatilho). Mutação M-F2c.
const HASH_DONO = 'b'.repeat(64);
const MENSAGEM = (sessao, seq) => ev(sessao, seq, 'dono.mensagem', { sha256: HASH_DONO, chars: 9 });
const NADA = (sessao, seq, g) => ev(sessao, seq, 'aprendizado.nada', { gatilho: g, motivo: 'só conversa' });

test('pendencia-dono-avisa-sem-bloquear (GM-23 S15, muda a asserção da M-F2c): com a ação sendo despachar, a `dono` aberta só avisa, no 1º Stop e nos seguintes', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'dono', [MENSAGEM('dono', 1)]);
  const r1 = stop(raiz);
  avisa(r1, /^Loop da entrega GM-10 tem aprendizado pendente: dono dono:1\. Feche com /);
  assert.match(r1.json.systemMessage, COMANDO);
  assert.deepEqual(estadoAprender(raiz), { entrega: 'GM-10', avisados: ['dono:1'] });
  avisa(stop(raiz), /aprendizado pendente: dono dono:1/);
  avisa(stop(raiz), /aprendizado pendente: dono dono:1/);
  assert.deepEqual(estadoAprender(raiz), { entrega: 'GM-10', avisados: ['dono:1'] });
});

test('segunda-mensagem-novo-aviso (GM-23 S15): fechada a 1ª, a 2ª mensagem do dono é gatilho novo, mas só avisa; o estado guarda o gatilho mais recente', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'dono', [MENSAGEM('dono', 1)]);
  avisa(stop(raiz), /dono dono:1/);
  avisa(stop(raiz), /dono dono:1/);
  // a 1ª fecha; sem pendência o Stop volta ao fluxo de sempre (despachar), sem falar de aprendizado
  diario(raiz, 'loop', [NADA('loop', 1, { sessao: 'dono', seq: 1 })]);
  const livre = stop(raiz);
  assert.ok(!/aprendizado pendente/.test(`${livre.json?.reason ?? ''}${livre.json?.systemMessage ?? ''}`), 'fechada, o Stop não cobra aprendizado');
  // a 2ª mensagem: novo gatilho, só aviso (S15)
  diario(raiz, 'dono', [MENSAGEM('dono', 2)]);
  avisa(stop(raiz), /dono dono:2/);
  assert.deepEqual(estadoAprender(raiz), { entrega: 'GM-10', avisados: ['dono:2'] });
  avisa(stop(raiz), /dono dono:2/);
  // sem fechar a 2ª, uma 3ª ancora na mais recente: outro gatilho, outro aviso
  diario(raiz, 'dono', [MENSAGEM('dono', 3)]);
  avisa(stop(raiz), /dono dono:3/);
});

test('pendencia-dono-nao-esconde-review: `dono` e review abertas, o Stop cita as duas numa só mensagem', () => {
  const raiz = repo();
  comPendenciaReview(raiz);
  diario(raiz, 'dono', [MENSAGEM('dono', 1)]);
  const r = stop(raiz);
  bloqueia(r, /review s:3, dono dono:1/);
  assert.deepEqual(estadoAprender(raiz), { entrega: 'GM-10', avisados: ['s:3', 'dono:1'] });
});

test('ci-vermelho-com-parar-ainda-block: acao=parar(ci_vermelho) não esconde a pendência (cálculo à parte)', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [ev('s', 1, 'ci.resultado', { verde: false }), ev('s', 2, 'ci.resultado', { verde: false })]);
  diario(raiz, 'mod', [ev('mod', 1, 'loop.parar', { motivo: 'ci_vermelho' })]);
  bloqueia(stop(raiz), /aprendizado pendente: parar mod:1/);
});

test('diario-fora-da-tabela-sem-block: diário que ordena mas a proximaAcao recusa avisa e não consulta pendência', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [...INICIO_T1(), ev('s', 3, 'review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, major: 2, blocker: 0 })]);
  const r = stop(raiz);
  avisa(r, /diário inválido/);
  assert.equal(existsSync(aprenderDe(raiz)), false, 'nada gravado');
});

test('stop-aprender-ausente-x-corrompido: ausente bloqueia calado; corrompido bloqueia com causa e reescreve', () => {
  const a = repo();
  comPendenciaReview(a);
  const ra = stop(a);
  bloqueia(ra);
  assert.equal(ra.json.systemMessage, undefined);

  const c = repo();
  comPendenciaReview(c);
  mkdirSync(join(c, '.harness'), { recursive: true });
  writeFileSync(aprenderDe(c), '{nao json');
  const rc = stop(c);
  bloqueia(rc, /review s:3/);
  assert.equal(rc.json.systemMessage, 'Loop: estado do aviso de aprendizado corrompido; recomeçou');
  assert.deepEqual(estadoAprender(c), { entrega: 'GM-10', avisados: ['s:3'] });
});

test('estado-forma-invalida-recomeca: avisados que não é lista de strings recomeça com causa, nunca "includes" de texto', () => {
  for (const ruim of [{ entrega: 'GM-10', avisados: 's:3' }, { entrega: 'GM-10', avisados: [3] }, { entrega: 'GM-10' }, [], null, { entrega: 7, avisados: [] }]) {
    const raiz = repo();
    comPendenciaReview(raiz);
    mkdirSync(join(raiz, '.harness'), { recursive: true });
    writeFileSync(aprenderDe(raiz), JSON.stringify(ruim));
    const r = stop(raiz);
    bloqueia(r, /review s:3/);
    assert.match(r.json.systemMessage, /corrompido; recomeçou/, JSON.stringify(ruim));
  }
});

test('estado-de-outra-entrega-recomeca-calado: block sem aviso de corrupção e estado reescrito', () => {
  const raiz = repo();
  comPendenciaReview(raiz);
  mkdirSync(join(raiz, '.harness'), { recursive: true });
  writeFileSync(aprenderDe(raiz), JSON.stringify({ entrega: 'GM-99', avisados: ['s:3'] }));
  const r = stop(raiz);
  bloqueia(r, /review s:3/);
  assert.equal(r.json.systemMessage, undefined);
  assert.deepEqual(estadoAprender(raiz), { entrega: 'GM-10', avisados: ['s:3'] });
});

test('estado-nao-grava-sem-block: sem como gravar o estado o Stop só avisa com a causa e o comando', () => {
  const raiz = repo();
  comPendenciaReview(raiz);
  mkdirSync(aprenderDe(raiz), { recursive: true }); // diretório no lugar do arquivo: nem lê nem recebe o rename
  const r = stop(raiz);
  avisa(r, /não grava/);
  assert.match(r.json.systemMessage, /review s:3/);
  assert.match(r.json.systemMessage, COMANDO);
});

test('pendencia-nao-toca-contador: o ramo da pendência não lê nem grava stop-contador nem pouso-pendente', () => {
  const raiz = repo();
  comPendenciaReview(raiz);
  mkdirSync(join(raiz, '.harness'), { recursive: true });
  const cont = JSON.stringify({ entrega: 'GM-10', linhas: 0, stops: 2 });
  const marc = JSON.stringify({ entrega: 'GM-10', linhas: 0 });
  writeFileSync(contadorDe(raiz), cont);
  writeFileSync(join(raiz, '.harness', 'pouso-pendente.json'), marc);
  bloqueia(stop(raiz));
  avisa(stop(raiz), /review s:3/);
  assert.equal(readFileSync(contadorDe(raiz), 'utf8'), cont);
  assert.equal(readFileSync(join(raiz, '.harness', 'pouso-pendente.json'), 'utf8'), marc);
  assert.deepEqual(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar'), [], 'e não grava loop.parar');
  const limpa = repo();
  comPendenciaReview(limpa);
  bloqueia(stop(limpa));
  assert.equal(existsSync(contadorDe(limpa)), false, 'não cria contador');
});

test('avisados-poda-fechadas: só as abertas ficam no estado; uma nova bloqueia de novo com todas', () => {
  const raiz = repo();
  comPendenciaReview(raiz);
  mkdirSync(join(raiz, '.harness'), { recursive: true });
  writeFileSync(aprenderDe(raiz), JSON.stringify({ entrega: 'GM-10', avisados: ['s:3', 'velha:9'] }));
  avisa(stop(raiz), /review s:3/);
  assert.deepEqual(estadoAprender(raiz), { entrega: 'GM-10', avisados: ['s:3'] });
  diario(raiz, 'mod', [ev('mod', 1, 'loop.parar', { motivo: 'teto_rodadas', task: 'T1' })]);
  const r = stop(raiz);
  bloqueia(r, /review s:3, parar mod:1|parar mod:1, review s:3/);
  assert.deepEqual(estadoAprender(raiz).avisados.sort(), ['mod:1', 's:3']);
});

test('subagent-vivo-silencio-com-pendencia: subagent vivo e PAUSAR calam antes da pendência', () => {
  const raiz = repo();
  comPendenciaReview(raiz);
  mudo(stop(raiz, { background_tasks: [{ type: 'subagent' }] }));
  assert.equal(existsSync(aprenderDe(raiz)), false);
  mkdirSync(join(raiz, '.harness'), { recursive: true });
  writeFileSync(join(raiz, '.harness', 'PAUSAR'), '');
  mudo(stop(raiz));
  assert.equal(existsSync(aprenderDe(raiz)), false);
});

test('parar-sem-progresso-do-stop-sem-pendencia: loop.parar sem_progresso do próprio hook segue em silêncio', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'stop-loop', [ev('stop-loop', 1, 'loop.parar', { motivo: 'sem_progresso', stops: 3 })]);
  mudo(stop(raiz));
  assert.equal(existsSync(aprenderDe(raiz)), false);
});

test('reason-lista-ate-6-com-resto-e-sem-controle: "e mais N", sessão com escape não vaza', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'x', [ev('m\u001bX', 1, 'loop.parar', { motivo: 'teto_rodadas', task: 'T1' })]); // a 1ª da lista: o escape tem de aparecer no reason
  for (let i = 1; i <= 8; i++) diario(raiz, `m${i}`, [ev(`m${i}`, 1, 'loop.parar', { motivo: 'teto_rodadas', task: 'T1' })]);
  const r = stop(raiz);
  bloqueia(r, /e mais 3\./);
  assert.equal((r.json.reason.match(/parar /g) ?? []).length, 6);
  assert.doesNotMatch(r.json.reason, /\u001b/);
  assert.equal(estadoAprender(raiz).avisados.length, 9, 'o estado guarda todas, não só as listadas');
});

test('duas-pendencias-por-proximaAcao-e-pelo-stop: a ação lista as 2 e o Stop cita as 2 (MINOR T7a)', async () => {
  const { proximaAcao } = await import(pathToFileURL(join(GATES, 'dist', 'loop.js')).href);
  const raiz = repo();
  plano(raiz);
  const evs = [...INICIO_T1(), REVIEW_MAJOR('s', 3), ev('mod', 1, 'loop.parar', { motivo: 'teto_rodadas', task: 'T1' })];
  diario(raiz, 's', evs.filter((e) => e.sessao === 's'));
  diario(raiz, 'mod', evs.filter((e) => e.sessao === 'mod'));
  const acao = proximaAcao(PLANO, evs, { slots: 1, percent: null, x: 50, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: false });
  assert.equal(acao.tipo, 'aprender');
  assert.deepEqual(acao.pendencias.map((p) => `${p.tipo} ${p.sessao}:${p.seq}`), ['review s:3', 'parar mod:1']);
  const r = stop(raiz);
  bloqueia(r, /review s:3/);
  assert.match(r.json.reason, /parar mod:1/);
});

test('fechada-a-pendencia-o-stop-volta-ao-normal: sem pendência concluir lista as liberações do dono', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [
    ...INICIO_T1(),
    ev('s', 3, 'review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }),
    ev('s', 4, 'task.integrada', { task: 'T1' }),
    ev('s', 5, 'task.reaberta', { task: 'T1', origem: 'dono' }),
  ]);
  const antes = stop(raiz);
  bloqueia(antes, /aprendizado pendente/);
  fecharPendenciasNoDiario(entregaDir(raiz), PLANO);
  avisa(stop(raiz), /Liberações do teto: T1 /);
});

test('t36-concluir-lista-a-sombra-e-o-dono (FIEL-15 c): cada liberação com quem liberou, task, hora e sessão; retomada não entra', () => {
  const P2 = { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }, { id: 'T2', deps: [], arquivos: ['b.ts'] }] };
  const raiz = repo();
  plano(raiz, P2);
  const teto = (s, n, t) => [
    ev(s, n, 'task.iniciada', { task: t, papel: 'implementador' }), ev(s, n + 1, 'task.concluida', { task: t }),
    ev(s, n + 2, 'review.veredito', { task: t, veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 }), ev(s, n + 3, 'task.iniciada', { task: t, papel: 'correcao' }),
    ev(s, n + 4, 'task.concluida', { task: t }), ev(s, n + 5, 'review.veredito', { task: t, veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 }),
  ];
  const fim = (s, n, t) => [
    ev(s, n, 'task.iniciada', { task: t, papel: 'implementador' }), ev(s, n + 1, 'task.concluida', { task: t }),
    ev(s, n + 2, 'review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }), ev(s, n + 3, 'task.integrada', { task: t }),
  ];
  const lib = (s, n, t, origem) => ev(s, n, 'task.reaberta', { task: t, origem, ...(origem === 'sombra' ? { hash: 'e'.repeat(64) } : {}) });
  const evs = [...teto('s', 1, 'T1'), lib('s', 7, 'T1', 'sombra'), ...fim('s', 8, 'T1'), ...teto('s', 12, 'T2'), lib('s', 18, 'T2', 'dono'), ...fim('s', 19, 'T2'), lib('s', 23, 'T2', 'retomada')];
  diario(raiz, 's', evs);
  fecharPendenciasNoDiario(entregaDir(raiz), P2);
  const r = stop(raiz);
  avisa(r, /concluído/);
  const ts = (seq) => evs.find((e) => e.seq === seq).ts;
  assert.match(r.json.systemMessage, new RegExp(`Liberações do teto: a Sombra liberou a T1 \\(${ts(7).replace(/\./g, '\\.')}, s\\), T2 \\(${ts(18).replace(/\./g, '\\.')}, s\\)\\. Se não foi você`));
  assert.equal((r.json.systemMessage.match(/T2/g) ?? []).length, 1, 'a retomada não é liberação');
  assert.doesNotMatch(r.json.systemMessage, /a Sombra liberou a T2/, 'a do dono não vira da Sombra');
});

// ------------------------------------------------------------------------------------- FX2: o comando do Stop roda de verdade (P9)

const LOOP_CLI = join(GATES, 'scripts', 'loop.mjs');
const gitOk = (cwd, ...a) => { const r = git(cwd, ...a); assert.equal(r.status, 0, r.stderr); };

/** Repo com commit (a fonte precisa ser versionada), plano e review MAJOR real no diário (pendência `review s:3`), via `append` real. */
function repoComPendenciaReal() {
  const dir = mkdtempSync(join(tmpdir(), 'stop-fx2-'));
  gitOk(dir, 'init', '-q', '-b', 'enabler/GM-10-loop');
  writeFileSync(join(dir, 'README.md'), 'x\n');
  gitOk(dir, 'add', '-A');
  gitOk(dir, '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'chore: base');
  plano(dir);
  const ed = entregaDir(dir);
  let n = 0;
  for (const [tipo, dados] of [['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.concluida', { task: 'T1' }],
    ['review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 }]]) {
    n += 1;
    const r = anexar(ed, 's', { ts: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(), autor: 't@t', sessao: 's', agente: 'orquestrador', tipo, dados });
    assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
  }
  return dir;
}

/** Comandos entre crases do texto do Stop, com os placeholders trocados por valores do repo de teste. */
function comandosDoTexto(texto, valores) {
  const crus = [...texto.matchAll(/`(loop\.mjs [^`]+)`/g)].map((m) => m[1]);
  return crus.map((c) => {
    let t = c;
    for (const [k, v] of Object.entries(valores)) t = t.split(k).join(v);
    assert.doesNotMatch(t, /<[^>]+>/, `placeholder sem valor em: ${t}`);
    return t.split(' ').slice(1);
  });
}

test('stop-comando-aprendizado-roda-de-verdade: cada comando citado pelo Stop grava ok:true E fecha a pendência que o Stop cobra', () => {
  const dir = repoComPendenciaReal();
  const r1 = stop(dir);
  bloqueia(r1, /aprendizado pendente: review s:3/);
  const texto = r1.json.reason;
  const PENDENTE = /aprendizado pendente: review s:3/;
  const base = { '<sessao:seq>': 's:3', '<t>': 'regra-de-teste', '<a>': 'instantaneo', '<arquivo>': 'README.md', '<n>': '3', '<E|A>': 'E' };
  const saida = (r) => `${r.json?.reason ?? ''}\n${r.json?.systemMessage ?? ''}`;
  // roda o comando numa cópia do repo e depois o Stop na MESMA cópia: a pendência citada tem de sumir
  const rodar = (args) => {
    const copia = mkdtempSync(join(tmpdir(), 'stop-fx2c-'));
    cpSync(dir, copia, { recursive: true });
    assert.match(saida(stop(copia)), PENDENTE, 'antes do comando a pendência existe na cópia');
    const r = spawnSync(process.execPath, [LOOP_CLI, ...args], { cwd: copia, encoding: 'utf8', env: env() });
    let j = null;
    try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
    return { j, out: r.stdout + r.stderr, depois: saida(stop(copia)) };
  };
  const fecha = (args, quem) => {
    const r = rodar(args);
    assert.equal(r.j?.ok, true, `${quem}: ${r.out}`);
    assert.doesNotMatch(r.depois, PENDENTE, `${quem}: o comando gravou mas a pendência continua aberta`);
  };
  const cmds = comandosDoTexto(texto, base);
  const d = cmds.filter((a) => a[1] === 'E' && a[2] === 'D');
  const m = cmds.filter((a) => a[1] === 'E' && a[2] === 'M');
  const nada = cmds.filter((a) => a[1] === 'nada');
  assert.equal(d.length + m.length + nada.length, cmds.length, 'todo comando citado é D, M ou nada');
  assert.equal(d.length, 1);
  assert.equal(m.length, 1);
  assert.equal(nada.length, 1);
  assert.ok(d[0].includes('--eventos'), 'D cita --eventos');
  assert.ok(!m[0].includes('--eventos') && !m[0].includes('--fonte'), 'M sem evidência');
  // a forma --fonte/--numero vem do texto (trecho entre crases), não montada aqui
  const trechoFonte = texto.match(/`(--fonte [^`]+)`/);
  assert.ok(trechoFonte, 'o texto cita a forma --fonte/--numero entre crases');
  let fonte = trechoFonte[1];
  for (const [k, v] of Object.entries(base)) fonte = fonte.split(k).join(v);
  assert.doesNotMatch(fonte, /<[^>]+>/);
  const semEventos = d[0].filter((x, i, arr) => x !== '--eventos' && arr[i - 1] !== '--eventos');
  const comFonte = [...semEventos, ...fonte.split(' ')];
  fecha(d[0], 'D com --eventos');
  fecha(comFonte, 'D com --fonte/--numero');
  fecha(m[0], 'M');
  fecha(nada[0], 'nada');
  // O Stop 2 só avisa, com o mesmo texto: o aviso também chega ao agente
  avisa(stop(dir), COMANDO);
});

// ------------------------------------------------------------------------------------- GM-14 T34 (FIEL-14 f, emenda 29): pouso pendente no Stop

const comOnboarding = (raiz) =>
  writeFileSync(join(raiz, 'harness.config.json'), JSON.stringify({ fluxo: { ferramenta: 'arquivos', resolvidoEm: '2026-11-01' } }));
const pousoDe = (raiz, sessao = 'S0') => diario(raiz, sessao, [ev(sessao, 1, 'sessao.pouso', { percent: null, x: 50, via: 'dono' })]);

test('stop-pouso-pendente-com-onboarding-nao-despacha-nem-para: vários Stops, nenhum block e nenhum loop.parar sem_progresso', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  sinalLoop(raiz); // GM-15 T18: o /clear só é pedido com o loop armado
  diario(raiz, 's', TASK_APROVADA('s')); // GM-15 T35 (r.12, D-P13): o pedido de /clear exige a fronteira e a leitura própria medida
  pousoDe(raiz);
  contextoDe(raiz, 'S1', 61);
  for (let i = 0; i < 6; i += 1) {
    const r = stop(raiz); // session_id S1 vem do stdin
    avisa(r, /aguardando o pouso do mod/);
  }
  assert.equal(linhasDoDiario(raiz).some((e) => e.tipo === 'loop.parar'), false);
  assert.equal(existsSync(contadorDe(raiz)), false, 'o Stop não conta sem progresso sob pouso pendente');
});

test('stop-sem-medicao-nao-pede-pouso (GM-15 T35 r.12, D-P13; GM-23 T2 S2/N1): pouso gravado sem mod, com onboarding e loop armado, SEM leitura ⇒ o Stop espera o /clear (aviso, sem block); o PEDIDO de /clear segue sendo do painel e da leitura medida', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  sinalLoop(raiz);
  pousoDe(raiz);
  const r = stop(raiz);
  avisa(r, /pouso pendente sem o mod; aguardando a conversa ser limpa/);
  assert.doesNotMatch(r.json.systemMessage, /\/clear/, 'D-P13: sem leitura medida o Stop não manda limpar');
});

test('pousar-sem-mod-stop-avisa (nota A, MP2-a, MP2-e): o Stop chama proximaAcao com podePousar false (parar sem_pouso com 0 vivos); com o pouso aceito sem mod é aviso de espera, sem block e sem loop.parar nem contador, em Stops repetidos', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  sinalLoop(raiz);
  pousoDe(raiz); // `loop.mjs pousar` via dono: percent nulo
  for (let i = 0; i < 6; i += 1) {
    const r = stop(raiz);
    avisa(r, /pouso pendente sem o mod; aguardando a conversa ser limpa/); // review r1 MINOR 2: mata a MP2-e fraca (cai no "digite /clear")
    assert.doesNotMatch(r.json.systemMessage, /digite \/clear/, 'o pouso só aceito sem mod não manda o dono limpar');
  }
  assert.equal(linhasDoDiario(raiz).some((e) => e.tipo === 'loop.parar'), false, 'não grava loop.parar');
  assert.equal(existsSync(contadorDe(raiz)), false, 'não conta sem progresso');
  // com a task concluída e sem veredito (revisor a despachar) vale o mesmo
  const raiz2 = repo();
  plano(raiz2);
  comOnboarding(raiz2);
  sinalLoop(raiz2);
  diario(raiz2, 's', TASK_APROVADA('s').slice(0, 2));
  pousoDe(raiz2);
  avisa(stop(raiz2), /pouso pendente/);
});

test('pousar-sem-mod-loop-desarmado-stop-pede-ligar (aprendizado 185, review r1 MINOR 3): pouso aceito sem mod com o wakeup do /loop desarmado ⇒ o Stop manda ligar o loop antes (não o aviso de espera)', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  pousoDe(raiz); // sem sinalLoop: loop desarmado
  const r = stop(raiz);
  avisa(r, /ligar o loop automático/);
  assert.doesNotMatch(r.json.systemMessage, /sem o mod; aguardando/);
  assert.equal(linhasDoDiario(raiz).some((e) => e.tipo === 'loop.parar'), false, 'não grava loop.parar');
});

test('stop-pouso-aceito-solta-pelo-clear (M5/#62): clear de outra sessão E clear da mesma sessão depois do pouso sem mod ⇒ o Stop volta a bloquear; o startup não solta', () => {
  for (const [sessaoDoClear, esperado] of [['S9', 'block'], ['S0', 'block'], ['S9-startup', 'aviso']]) {
    const raiz = repo();
    plano(raiz);
    comOnboarding(raiz);
    sinalLoop(raiz);
    pousoDe(raiz); // sessão S0
    const origem = sessaoDoClear.endsWith('-startup') ? 'startup' : 'clear';
    const sessao = sessaoDoClear.replace('-startup', '');
    diario(raiz, sessao, [ev(sessao, sessao === 'S0' ? 2 : 1, 'sessao.inicio', { origem })]);
    if (esperado === 'block') bloqueia(stop(raiz), /T1/);
    else avisa(stop(raiz), /pouso pendente/);
  }
});

test('stop-com-mod-regra-da-leitura-igual (regressão): pouso sem mod + leitura própria abaixo de X despacha; acima de X avisa o pouso do mod', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  sinalLoop(raiz);
  diario(raiz, 's', TASK_APROVADA('s'));
  pousoDe(raiz);
  contextoDe(raiz, 'S1', 20);
  bloqueia(stop(raiz), /T1/);
  contextoDe(raiz, 'S1', 61);
  avisa(stop(raiz), /aguardando o pouso do mod/);
});

test('stop-pouso-sem-onboarding-segue-a-2-0: o mesmo diário sem fluxo.resolvidoEm ainda despacha', () => {
  const raiz = repo();
  plano(raiz);
  pousoDe(raiz);
  bloqueia(stop(raiz), /T1/);
});

test('stop-pouso-limpo-volta-a-despachar: sessao.inicio clear de outra sessão depois do pouso tira o pendente', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  pousoDe(raiz);
  diario(raiz, 'S9', [ev('S9', 1, 'sessao.inicio', { origem: 'clear' })]);
  bloqueia(stop(raiz), /T1/);
});

// ------------------------------------------------------------------------------------- GM-14 T53 (emendas 52 e 53): o Stop no teto, com o mod medindo

/** `.harness/contexto/<sessao>.json` como o mod grava: `{percent, fonte, em}` */
const contextoDe = (raiz, sessao, percent, { fonte = 'mod', idadeMs = 0 } = {}) => {
  mkdirSync(join(raiz, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(raiz, '.harness', 'contexto', `${sessao}.json`), JSON.stringify({ percent, fonte, em: new Date(Date.now() - idadeMs).toISOString() }));
};

/**
 * GM-26 T8 (P19): leitura só com `percent` (sem tokens) e sem veredito é conversa suja (`contextoDaDecisao`, T2): o pouso espera o `decidido`, e o Stop o diz. Os testes de teto abaixo
 * que querem "aguardando o pouso do mod" registram a conversa antes (`conversa.decidida {nada}` da S1, depois do `sessao.inicio` dela quando há).
 */
const conversaRegistrada = (raiz, sessao = 'S1') => diario(raiz, sessao, [ev(sessao, 9, 'conversa.decidida', { nada: true })]);

/** `sessao.inicio {origem}` como o `cartao-sessao.mjs` o grava (ts explícito, relativo a agora). */
const inicioEm = (raiz, sessao, origem, msAntes) =>
  diario(raiz, sessao, [{ ...ev(sessao, 1, 'sessao.inicio', { origem }), ts: new Date(Date.now() - msAntes).toISOString() }]);

test('stop-ignora-leitura-anterior-ao-clear (REQ-POU-1): leitura de S1 em 61 % MEDIDA antes do clear de S1 não prende o Stop no teto; depois do clear vale; clear de outra sessão não apaga', () => {
  const cena = (sessaoDoClear, msClear, msLeitura) => {
    const raiz = repo();
    plano(raiz);
    contextoDe(raiz, 'S1', 61, { idadeMs: msLeitura });
    if (sessaoDoClear !== null) inicioEm(raiz, sessaoDoClear, 'clear', msClear);
    conversaRegistrada(raiz); // seq 9, depois do `sessao.inicio` (seq 1) de qualquer sessão
    return stop(raiz);
  };
  avisa(cena(null, 0, 30_000), /contexto no teto, aguardando o pouso do mod/); // controle: sem clear a leitura vale
  bloqueia(cena('S1', 10_000, 30_000), /T1/); // leitura (30 s) anterior ao clear (10 s)
  avisa(cena('S1', 30_000, 10_000), /contexto no teto, aguardando o pouso do mod/); // leitura posterior ao clear
  avisa(cena('S9', 10_000, 30_000), /contexto no teto, aguardando o pouso do mod/); // clear de outra sessão não apaga
});

test('stop-no-teto-nao-pede-despacho: o incidente (pousar manual do dono, sem /clear, contexto 61 %, repo sem onboarding) ⇒ aguardando o pouso do mod; nunca block', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', TASK_APROVADA('s')); // há fronteira: o veredito que o pouso espera
  pousoDe(raiz); // `loop.mjs pousar` via dono; sem sessao.inicio de /clear
  contextoDe(raiz, 'S1', 61);
  for (let i = 0; i < 5; i += 1) avisa(stop(raiz), /aguardando o pouso do mod/);
  assert.equal(linhasDoDiario(raiz).some((e) => e.tipo === 'loop.parar'), false);
  assert.equal(existsSync(contadorDe(raiz)), false);
});

test('stop-teto-sem-pouso-ainda: contexto >= X (fronteira ainda sem pouso) e a ação é despachar implementador ⇒ não pede despacho', () => {
  const raiz = repo();
  plano(raiz);
  contextoDe(raiz, 'S1', 61);
  conversaRegistrada(raiz);
  avisa(stop(raiz), /contexto no teto, aguardando o pouso do mod/);
});

test('stop-teto-revisor-segue: o revisor que fecha a fronteira continua sendo pedido no teto', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', TASK_APROVADA('s').slice(0, 2)); // concluída sem veredito: ação = despachar revisor
  contextoDe(raiz, 'S1', 61);
  bloqueia(stop(raiz), /T1/);
});

test('stop-pouso-abaixo-de-x-libera (I1): a PRÓPRIA leitura da sessão (S1) abaixo de X libera o despacho, sem depender de sucessora nem de /clear no diário', () => {
  const raiz = repo();
  plano(raiz);
  pousoDe(raiz);
  contextoDe(raiz, 'S1', 20);
  bloqueia(stop(raiz), /T1/);
});

test('stop-por-sessao (I1, ciclo 3): a leitura de OUTRA sessão nunca libera nem prende; só a da que pergunta', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', TASK_APROVADA('s'));
  pousoDe(raiz); // pouso da S0
  contextoDe(raiz, 'S1', 61); // a que pergunta (hook S1) segue em X
  contextoDe(raiz, 'S0', 5);
  contextoDe(raiz, 'S9', 5);
  diario(raiz, 'S9', [ev('S9', 1, 'sessao.inicio', { origem: 'clear' })]); // /clear alheio
  avisa(stop(raiz), /aguardando o pouso do mod/);
  // a outra sessão (S2), baixa, não é presa à S1 alta nem ao pouso
  contextoDe(raiz, 'S2', 4);
  const r = stop(raiz, { session_id: 'S2' });
  assert.doesNotMatch(r.json?.systemMessage ?? '', /aguardando o pouso do mod/);
});

/** pouso VELHO (fronteira anterior) e fronteira nova: a=T1 integrada, pouso S0, T2 com veredito e integrada, e T3 concluída (revisor) ou aprovada (integrar) */
const TRES = { entrega: 'GM-10', tasks: ['T1', 'T2', 'T3'].map((id) => ({ id, deps: [], arquivos: [`${id}.ts`] })) };
function pousoVelhoFronteiraNova(raiz, t3) {
  plano(raiz, TRES);
  const t = (sessao, seq, task, ...resto) => [
    ev(sessao, seq, 'task.iniciada', { task, papel: 'implementador' }), ev(sessao, seq + 1, 'task.concluida', { task, sha: 'x' }), ...resto,
  ];
  const ver = (sessao, seq, task) => ev(sessao, seq, 'review.veredito', { task, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 });
  const integ = (sessao, seq, task) => ev(sessao, seq, 'task.integrada', { task, sha: 'd' });
  diario(raiz, 's1', [...t('s1', 1, 'T1', ver('s1', 3, 'T1'), integ('s1', 4, 'T1'))]);
  diario(raiz, 'S0', [ev('S0', 1, 'sessao.pouso', { percent: 61, x: 50 })]);
  diario(raiz, 's2', [...t('s2', 1, 'T2', ver('s2', 3, 'T2'), integ('s2', 4, 'T2'))]);
  diario(raiz, 's3', t3 === 'revisor' ? t('s3', 1, 'T3') : t('s3', 1, 'T3', ver('s3', 3, 'T3')));
}
test('R4-STOP-C pouso-velho-fronteira-nova-despacha-o-revisor (c3, MAJOR-1): com o mod medindo a sessão em 61 %, o Stop real dá block do revisor, não "digite /clear" (com e sem onboarding)', () => {
  for (const onb of [false, true]) {
    const raiz = repo();
    pousoVelhoFronteiraNova(raiz, 'revisor');
    if (onb) comOnboarding(raiz);
    contextoDe(raiz, 'S1', 61);
    const r = stop(raiz);
    bloqueia(r, /T3/);
    assert.doesNotMatch(r.json?.reason ?? '', /\/clear/);
  }
});
test('R4-STOP-B pouso-velho-fronteira-nova-integra (c3, MAJOR-1; GM-31 T9, P19): com T3 aprovada e a leitura no limite o Stop dá a ação do proxima (pousar: o teto), não manda integrar nem limpar', () => {
  const raiz = repo();
  pousoVelhoFronteiraNova(raiz, 'integrar');
  contextoDe(raiz, 'S1', 61);
  const r = stop(raiz);
  avisa(r, /contexto no teto/); // conversa suja e sem decidido: o proxima diz {pousar, antes: decidido}, e o Stop o comando decidido
  assert.doesNotMatch(r.json.systemMessage, /integre|\/clear/i);
});
test('R4-STOP-A controle: o pouso da fronteira ATUAL (sem veredito depois dele) segue aguardando o mod', () => {
  const raiz = repo();
  plano(raiz, TRES);
  diario(raiz, 's1', TASK_APROVADA('s1'));
  pousoDe(raiz);
  contextoDe(raiz, 'S1', 61);
  avisa(stop(raiz), /aguardando o pouso do mod/);
});
test('T59-STOP-impasse-revisor-pendente (emenda 67): pouso da fronteira feito, T1 integrada, T2 concluída à espera do revisor, o mod medindo 61 % ⇒ o Stop avisa que o mod pousa e NUNCA pede despacho (nem do revisor), com e sem onboarding, em vários Stops', () => {
  for (const onb of [false, true]) {
    const raiz = repo();
    plano(raiz, TRES);
    if (onb) comOnboarding(raiz);
    diario(raiz, 's1', [...TASK_APROVADA('s1'), ev('s1', 4, 'task.integrada', { task: 'T1', sha: 'd' })]);
    pousoDe(raiz);
    diario(raiz, 's2', [ev('s2', 1, 'task.iniciada', { task: 'T2', papel: 'implementador' }), ev('s2', 2, 'task.concluida', { task: 'T2', sha: 'y' })]);
    contextoDe(raiz, 'S1', 61);
    for (let i = 0; i < 4; i += 1) {
      const r = stop(raiz);
      avisa(r, /aguardando o pouso do mod/);
      assert.doesNotMatch(r.json.systemMessage, /\bT2\b|revisor/i);
    }
    // controle: com a leitura própria baixa (o /clear já limpou), o revisor é pedido
    contextoDe(raiz, 'S1', 4);
    bloqueia(stop(raiz), /T2/);
  }
});
test('R3-STOP stop-sessao-nova-depois-de-sucessora-fechada (MAJOR-5): a sucessora (A2) calou, o dia seguinte abre S1 por startup medindo 4 %; o Stop libera (block), não fica aguardando', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  diario(raiz, 's', TASK_APROVADA('s'));
  pousoDe(raiz); // pouso da S0
  diario(raiz, 'A2', [ev('A2', 1, 'sessao.retomada', { via: 'mod', chars: 10 })]);
  diario(raiz, 'S1', [ev('S1', 1, 'sessao.inicio', { origem: 'startup' })]);
  contextoDe(raiz, 'A2', 30, { idadeMs: 20 * 3_600_000 }); // a sucessora fechou há 20 h
  contextoDe(raiz, 'S1', 4);
  bloqueia(stop(raiz), /T1/); // controle: a leitura própria baixa libera
  contextoDe(raiz, 'S1', 61);
  avisa(stop(raiz), /aguardando o pouso do mod/); // e a própria alta prende
});

test('stop-mod-desligado-o-clear-do-dono-libera (r1 MAJOR-3): leitura do mod velha (10 min) = sem mod; o /clear do dono (sessao.inicio) tira o pendente e a instrução do Stop é verdadeira', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  sinalLoop(raiz); // GM-15 T18: o /clear só é pedido com o loop armado
  pousoDe(raiz);
  contextoDe(raiz, 'S0', 61, { idadeMs: 600_000 }); // o mod calou depois do pouso
  // GM-15 T35 (r.12, D-P13): sem leitura fresca não há pedido de /clear, e o Stop não manda limpar às cegas.
  // GM-23 T2 (S2/N1): o `pousar` aceito sem mod faz o Stop ESPERAR a conversa limpa (aviso, nada despacha) em vez de seguir o despacho.
  const r0 = stop(raiz);
  avisa(r0, /pouso pendente sem o mod; aguardando a conversa ser limpa/);
  assert.doesNotMatch(JSON.stringify(r0.json ?? {}), /digite \/clear/);
  diario(raiz, 'S9', [ev('S9', 1, 'sessao.inicio', { origem: 'clear' })]);
  // o /clear do dono libera: a ação volta a ser pedida (1º block), sem falar em pouso nem mandar limpar de novo
  const r1 = stop(raiz, { session_id: 'S9' });
  bloqueia(r1, /T1/);
  assert.doesNotMatch(r1.json.reason, /digite \/clear|pouso pendente/);
});

test('stop-nao-diz-pouso-pendente-sem-fronteira (r1 MINOR-5, c3): pouso sem review.veredito não é pouso de fronteira nenhuma; o Stop não manda limpar, só diz que o contexto está no teto', () => {
  const raiz = repo();
  plano(raiz);
  pousoDe(raiz); // sem veredito no diário
  contextoDe(raiz, 'S1', 61);
  const r = stop(raiz);
  assert.doesNotMatch(r.json?.systemMessage ?? '', /digite \/clear|pouso pendente/);
  avisa(r, /contexto no teto/);
});

test('stop-nao-diz-aguardando-depois-de-sem_pouso (r1 MINOR-5): o mod desistiu (loop.parar sem_pouso); o Stop não promete o pouso do mod', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', TASK_APROVADA('s'));
  diario(raiz, 'S0', [ev('S0', 1, 'sessao.pouso', { percent: 61, x: 50 }), ev('S0', 2, 'loop.parar', { motivo: 'sem_pouso', causa: 'sem_confirmacao' })]);
  contextoDe(raiz, 'S1', 61);
  const r = stop(raiz);
  assert.doesNotMatch(r.json?.systemMessage ?? '', /aguardando o pouso do mod/);
});

test('stop-leitura-que-nao-vale-e-sem-mod: velha (> 120 s), de fonte transcript ou só de outra sessão ⇒ sem leitura própria fresca ⇒ a regra sem mod (sem onboarding o Stop despacha como na 2.0)', () => {
  for (const [sessao, opcoes] of [['S1', { idadeMs: 300_000 }], ['S0', {}], ['S1', { fonte: 'transcript' }]]) {
    const raiz = repo();
    plano(raiz);
    diario(raiz, 's', TASK_APROVADA('s'));
    pousoDe(raiz);
    contextoDe(raiz, sessao, 90, opcoes);
    const r = stop(raiz);
    assert.doesNotMatch(r.json?.systemMessage ?? '', /aguardando o pouso do mod/);
  }
});

// ------------------------------------------------------------------------------------- T48 (emenda 43, FIEL-1 b/c, asserção 8): entrega publicada

const PR_MERGEADO = (sessao = 'pub') => ev(sessao, 1, 'fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', branch: 'wt/GM-10-8' } });
const PR_ABERTO = (sessao = 'pub') => ev(sessao, 2, 'fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 8, estado: 'aberto', branch: 'wt/GM-10-8' } });

// GM-21 (emenda 6, T1): "publicada" exige plano sem task aberta (DT1): o plano tem T1 e T2, ambas `task.fora` (cortadas); o caso irmão deixa T1 e T2 abertas e o Stop bloqueia.
const PLANO_2 = { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }, { id: 'T2', deps: [], arquivos: ['b.ts'] }] };
// 1 arquivo de diário por task (sem a cadeia de hash entre linhas do mesmo arquivo, que o fixture não monta)
const FORA = (task) => ev(`fora-${task}`, 1, 'task.fora', { task, como: 'cortada', motivo: 'fora do corte', origem: 'dono' });

test('publicada-nao-recebe-loop.parar: entrega com PR mergeado e plano.json fica em silêncio nos Stops e nada é gravado nela', () => {
  const raiz = repo();
  plano(raiz, PLANO_2);
  diario(raiz, 'pub', [PR_MERGEADO()]);
  for (const t of ['T1', 'T2']) diario(raiz, `fora-${t}`, [FORA(t)]);
  const antes = linhasDoDiario(raiz).length;
  for (let i = 0; i < 6; i++) mudo(stop(raiz));
  assert.equal(linhasDoDiario(raiz).length, antes);
  assert.equal(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar').length, 0);
  assert.equal(existsSync(contadorDe(raiz)), false, 'o Stop não conta sem_progresso em publicada');
});

test('publicada-nao-com-plano-aberto (GM-21 emenda 6): o mesmo PR mergeado com T1 e T2 abertas não é publicada: o Stop bloqueia pedindo a T1', () => {
  const raiz = repo();
  plano(raiz, PLANO_2);
  diario(raiz, 'pub', [PR_MERGEADO()]);
  bloqueia(stop(raiz), /T1/);
});

test('encerrada-ligada-pelo-dono-segue-publicada (GM-15 T3, REQ-ENT-1 c): entrega.encerrada + dono.resposta ligando a sessão do Stop ⇒ silêncio, nada gravado', () => {
  const raiz = repo();
  plano(raiz);
  const w = (sessao, tipo, dados, ts) => assert.equal(anexar(entregaDir(raiz), sessao, { ts, autor: 'a', sessao, agente: 'orquestrador', tipo, dados }).ok, true);
  w('SDONO', 'fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'wt/GM-10-8' } }, '2026-11-03T09:00:00.000Z');
  w('SDONO', 'dono.resposta', { pergunta: 'SDONO:1', opcao: 1, rotulo: 'GM-10' }, '2026-11-03T09:00:01.000Z');
  w('pub', 'entrega.encerrada', { entrega: 'GM-10', pr: 7, via: 'head', mergeado_em: '2026-11-03T08:00:00.000Z' }, '2026-11-03T08:00:01.000Z');
  const antes = linhasDoDiario(raiz).length;
  for (let i = 0; i < 6; i++) mudo(stop(raiz, { session_id: 'SDONO' }));
  assert.equal(linhasDoDiario(raiz).length, antes);
  assert.equal(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar').length, 0);
  assert.equal(existsSync(contadorDe(raiz)), false, 'o Stop não conta sem_progresso em entrega encerrada, ainda que o dono a tenha ligado');
});

test('publicada-vizinho-pr-aberto-continua-gravando: PR mergeado e outro aberto não é publicada; o 3º Stop grava loop.parar', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'pub', [PR_MERGEADO(), PR_ABERTO()]);
  bloqueia(stop(raiz));
  avisa(stop(raiz), /já foi pedida/);
  avisa(stop(raiz), /já foi pedida/);
  avisa(stop(raiz), /Gravei loop\.parar/);
  assert.equal(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar').length, 1);
});

test('publicada-vizinho-sem-2o-fato: PR mergeado sem plano.json, spec nem ledger não identifica a entrega (a regra da trilha); sem plano o Stop segue em silêncio sem gravar', () => {
  const raiz = repo();
  diario(raiz, 'pub', [PR_MERGEADO()]);
  const antes = linhasDoDiario(raiz).length;
  mudo(stop(raiz));
  assert.equal(linhasDoDiario(raiz).length, antes);
});

// ------------------------------------------------------------------------------------- GM-15 T16: X decimal e ligação com idPadraoDe

test('stop-x-decimal (GM-15 STP-1/HIG-1): GABARITO_POUSO_X=37.5 vale igual ao pouso.ts; 40 % já é teto, e com X inteiro só (50) não seria', () => {
  const raiz = repo();
  plano(raiz);
  contextoDe(raiz, 'S1', 40);
  conversaRegistrada(raiz);
  avisa(stop(raiz, {}, { env: { GABARITO_POUSO_X: '37.5' } }), /contexto no teto, aguardando o pouso do mod/);
  bloqueia(stop(raiz, {}, { env: { GABARITO_POUSO_X: '45.5' } }), /T1/); // 40 < 45.5: fora do teto
  const outro = repo(); // S1: a mesma ação sem progresso só bloqueia 1 vez; um repo por pergunta
  plano(outro);
  contextoDe(outro, 'S1', 40);
  bloqueia(stop(outro), /T1/); // sem a variável: X = 50, 40 % fora do teto
});

test('stop-x-invalido-volta-ao-padrao: 0, 100.1, texto e "37,5" caem em 50 (40 % fora do teto), como lerX', () => {
  for (const x of ['0', '100.1', 'abc', '37,5', '-5', '']) {
    const raiz = repo(); // repo novo por caso: o contador de "sem progresso" é por repo
    plano(raiz);
    contextoDe(raiz, 'S1', 40);
    bloqueia(stop(raiz, {}, { env: { GABARITO_POUSO_X: x } }), /T1/);
  }
});

test('stop-branch-hotfix-respeita-idPadrao-da-origem (GM-15 hotfix, MINOR r1): origin/HEAD com fluxo.idPadrao só PBI-n ⇒ hotfix/GM-10-x não é entrega e o Stop fica mudo', () => {
  bloqueia(stop((() => { const r = repo('hotfix/GM-10-x'); plano(r); return r; })()), /T1/); // controle: sem config própria o padrão acha GM-10
  const raiz = repo('hotfix/GM-10-x');
  plano(raiz);
  writeFileSync(join(raiz, 'harness.config.json'), JSON.stringify({ fluxo: { idPadrao: '^PBI-\\d+$' } }));
  git(raiz, 'add', 'harness.config.json');
  git(raiz, 'commit', '-q', '-m', 'chore: config');
  git(raiz, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(raiz, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  mudo(stop(raiz));
  assert.equal(existsSync(contadorDe(raiz)), false);
});

// ------------------------------------------------------------------------------------- GM-15 T18 (REQ-AUT-2 c, REQ-POU-3, REQ-POU-4): o Stop avisa trava longa, pouso e loop desligado

/** Evento com o `ts` relativo ao AGORA (a trava mede idade; fixture datada de 2026-11-03 já nasce "há dias"). */
const evAgo = (sessao, seq, tipo, dados, minAtras) => ({
  seq, ts: new Date(Date.now() - minAtras * 60_000).toISOString(), autor: 'a', sessao, agente: 'orquestrador', tipo, dados, hash_anterior: null,
});
const CI_VERMELHO_HA = (min, sessao = 'ci') => [
  evAgo(sessao, 1, 'ci.resultado', { verde: false }, min + 1),
  evAgo(sessao, 2, 'ci.resultado', { verde: false }, min),
];
const avisosDoStop = (raiz, sessao = 'S1') => join(raiz, '.harness', 'contexto', `stop-avisos.${sessao}.json`);
/** O sinal do loop como o mod da T17 o grava: `.harness/contexto/loop-dinamico.<sessao>.json`. */
const sinalLoop = (raiz, sessao = 'S1', { estado = 'armado', idadeMs = 0, sessaoNoArquivo = sessao, texto } = {}) => {
  mkdirSync(join(raiz, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(raiz, '.harness', 'contexto', `loop-dinamico.${sessao}.json`), texto ?? JSON.stringify({
    estado, intervalo: 0, dinamico: estado === 'armado' ? 1 : 0, sessao: sessaoNoArquivo, em: new Date(Date.now() - idadeMs).toISOString(),
  }));
};

test('trava-30min-avisa-1x (REQ-AUT-2 c): parar há mais de 30 min ⇒ "parado há N min: <motivo>" com o comando, 1 vez por trava; o 2º Stop volta ao aviso curto', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'ci', CI_VERMELHO_HA(45));
  const r1 = stop(raiz);
  avisa(r1, /[Pp]arado há 4\d min: CI vermelho duas vezes/);
  assert.match(r1.json.systemMessage, /`\/gabarito retomar`/, 'o comando vem no texto');
  assert.match(r1.json.systemMessage, /\[ci_vermelho\]/, 'o aviso de sempre continua inteiro');
  for (let i = 0; i < 3; i += 1) {
    const r = stop(raiz);
    avisa(r, /parou: CI vermelho duas vezes \[ci_vermelho\]/);
    assert.doesNotMatch(r.json.systemMessage, /[Pp]arado há|`\/gabarito retomar`/, 'a trava já foi avisada: o texto longo não repete');
  }
});

test('trava-recente-sem-texto-longo: parar há 10 min fica no aviso curto e não grava estado', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'ci', CI_VERMELHO_HA(10));
  const r = stop(raiz);
  avisa(r, /parou: CI vermelho duas vezes/);
  assert.doesNotMatch(r.json.systemMessage, /[Pp]arado há/);
  assert.equal(existsSync(avisosDoStop(raiz)), false);
});

test('motivo-novo-aviso-novo: a mesma entrega parada por OUTRO motivo (outra chave) avisa de novo', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'ci', CI_VERMELHO_HA(90));
  avisa(stop(raiz), /[Pp]arado há \d+ min: CI vermelho duas vezes/);
  avisa(stop(raiz), /parou: CI vermelho/); // 2º: curto
  // o CI fica verde e a única task sai do alvo: outro motivo (nao_conseguiu), outro início
  diario(raiz, 'ci', [evAgo('ci', 3, 'ci.resultado', { verde: true }, 80), evAgo('ci', 4, 'task.fora', { task: 'T1', como: 'cortada', motivo: 'x', origem: 'dono' }, 70)]);
  const r = stop(raiz);
  avisa(r, /[Pp]arado há 7\d min: sem próxima ação e sem agente vivo/);
  assert.match(r.json.systemMessage, /`\/gabarito retomar`/);
  assert.equal(JSON.parse(readFileSync(avisosDoStop(raiz), 'utf8')).trava.length, 2, 'duas chaves: motivo + início de cada trava');
});

test('mesmo-motivo-inicio-novo-avisa-de-novo (REQ-AUT-2 c, chave = motivo + início): a mesma trava reaberta depois de progresso ganha o texto longo outra vez', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'ci', CI_VERMELHO_HA(90));
  avisa(stop(raiz), /[Pp]arado há \d+ min: CI vermelho duas vezes/);
  avisa(stop(raiz), /parou: CI vermelho/);
  // o CI fica verde (progresso) e vermelho 2 vezes de novo, há ~40 min: mesmo motivo, início novo
  diario(raiz, 'ci', [
    evAgo('ci', 3, 'ci.resultado', { verde: true }, 80),
    evAgo('ci', 4, 'ci.resultado', { verde: false }, 41),
    evAgo('ci', 5, 'ci.resultado', { verde: false }, 40),
  ]);
  const r = stop(raiz);
  avisa(r, /[Pp]arado há 4\d min: CI vermelho duas vezes/);
  assert.equal(JSON.parse(readFileSync(avisosDoStop(raiz), 'utf8')).trava.length, 2, 'duas chaves, o mesmo motivo com inícios diferentes');
});

test('avisos-por-sessao-sob-contexto: o estado fica em .harness/contexto/stop-avisos.<sessao>.json (ignorado pelo git) e uma sessão não cala a outra', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'ci', CI_VERMELHO_HA(90));
  avisa(stop(raiz, { session_id: 'SA' }), /[Pp]arado há/);
  avisa(stop(raiz, { session_id: 'SA' }), /parou: CI vermelho/);
  assert.equal(existsSync(avisosDoStop(raiz, 'SA')), true);
  assert.equal(existsSync(join(raiz, '.harness', 'stop-avisos.json')), false, 'nada de arquivo único por repo');
  avisa(stop(raiz, { session_id: 'SB' }), /[Pp]arado há/); // SB não vê o que se disse a SA
  assert.equal(existsSync(avisosDoStop(raiz, 'SB')), true);
  const real = spawnSync('git', ['check-ignore', '-q', '.harness/contexto/stop-avisos.SA.json'], { cwd: join(GATES, '..', '..', '..') }); // o .gitignore do repo (o fixture não tem um)
  assert.equal(real.status, 0, 'o arquivo cai no que o .gitignore do repo cobre');
});

test('avisos-id-ruim-nao-grava: session_id fora de [A-Za-z0-9-]{1,128} avisa (nunca prende) e não grava arquivo', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'ci', CI_VERMELHO_HA(90));
  for (const id of ['../x', 'a.b', 'a'.repeat(129)]) {
    avisa(stop(raiz, { session_id: id }), /[Pp]arado há/);
    avisa(stop(raiz, { session_id: id }), /[Pp]arado há/); // sem chave, repete: só o custo de repetir
  }
  assert.deepEqual(existsSync(join(raiz, '.harness', 'contexto')) ? readdirSync(join(raiz, '.harness', 'contexto')).filter((n) => n.startsWith('stop-avisos')) : [], []);
  assert.equal(existsSync(join(raiz, 'x.json')), false);
});

test('leitura-propria-ausente-perde-so-o-aviso-de-contexto: dist/pouso-pendente.js sem leituraPropria não derruba o Stop em "hook falhou"', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  contextoDe(raiz, 'S1', 61);
  const script = copiaSemDist(false, readdirSync(join(GATES, 'dist')));
  const dpp = join(dirname(dirname(script)), 'dist', 'pouso-pendente.js');
  writeFileSync(dpp, readFileSync(dpp, 'utf8').replace('export function leituraPropria', 'function leituraPropria'));
  const r = stop(raiz, {}, { script });
  assert.equal(r.rc, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /hook Stop falhou/);
  // GM-15 T35 (r.12): sem a leitura própria não há pedido de /clear; o Stop não manda limpar nem ligar o loop por ele
  assert.doesNotMatch(r.stdout, /digite \/clear/);
});

test('trava-longa-texto-puro: o comando de quem destrava o teto cita a task; id hostil não entra cru', () => {
  const t = textoTravaLonga({ tipo: 'parar', motivo: 'teto_rodadas', task: 'T1' }, 45);
  assert.match(t, /[Pp]arado há 45 min: teto de rodadas de review/);
  assert.match(t, /`\/gabarito-mestre:liberar T1`/);
  const h = textoTravaLonga({ tipo: 'parar', motivo: 'teto_rodadas', task: 'T1`; rm -rf *' }, 31);
  assert.doesNotMatch(h, /`;|rm -rf \*/);
  assert.match(textoTravaLonga({ tipo: 'parar', motivo: 'nao_conseguiu' }, 31), /`\/gabarito retomar`/);
});


test('contexto-alto-sem-pouso-avisa (REQ-POU-3): contexto >= X, sem sessao.pouso desta sessão e loop armado ⇒ "limpar a conversa", e quem limpa é o mod', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  sinalLoop(raiz);
  contextoDe(raiz, 'S1', 61);
  const r = stop(raiz);
  avisa(r, /limpar a conversa/);
  assert.match(r.json.systemMessage, /[Qq]uem limpa é o mod/);
  assert.match(r.json.systemMessage, /61 %/);
  assert.doesNotMatch(r.json.systemMessage, /\/clear/, 'o agente nunca é mandado digitar /clear');
});

test('contexto-alto-com-pouso-quieto: a sessão já pousou (sessao.pouso dela na fronteira) ⇒ o aviso de limpar não repete; o do mod esperando segue', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  sinalLoop(raiz);
  diario(raiz, 's', TASK_APROVADA('s'));
  diario(raiz, 'S1', [{ ...ev('S1', 1, 'sessao.pouso', { percent: 61, x: 50 }) }]);
  contextoDe(raiz, 'S1', 61);
  const r = stop(raiz);
  avisa(r, /aguardando o pouso do mod/);
  assert.doesNotMatch(r.json.systemMessage, /limpar a conversa/);
});

test('contexto-alto-pouso-de-outra-sessao-ainda-avisa: o pouso de OUTRA sessão não cala esta (I1, por sessão)', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  sinalLoop(raiz);
  diario(raiz, 's', TASK_APROVADA('s'));
  diario(raiz, 'S0', [ev('S0', 1, 'sessao.pouso', { percent: 61, x: 50 })]);
  contextoDe(raiz, 'S1', 61);
  avisa(stop(raiz), /limpar a conversa/);
});

test('contexto-abaixo-de-x-quieto: leitura própria abaixo de X não manda limpar nada', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  sinalLoop(raiz);
  contextoDe(raiz, 'S1', 20);
  const r = stop(raiz);
  bloqueia(r, /T1/);
  assert.doesNotMatch(r.json.systemMessage ?? '', /limpar a conversa/);
});

test('sem-loop-dinamico-avisa (REQ-POU-4): com onboarding, ação pendente e sem o sinal da T17 ⇒ "ligar o loop automático", sem bloquear por isso e 1 vez por sessão', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  const r1 = stop(raiz);
  bloqueia(r1, /T1/); // a ação do loop segue valendo
  assert.match(r1.json.systemMessage, /ligar o loop automático/);
  const r2 = stop(raiz);
  avisa(r2, /já foi pedida.*T1/); // S1: a mesma ação sem progresso só bloqueia 1 vez
  assert.doesNotMatch(r2.json.systemMessage ?? '', /ligar o loop automático/, '1 vez por sessão, não a cada turno');
  // outra sessão: avisa de novo
  const r3 = stop(raiz, { session_id: 'S2' });
  assert.match(r3.json.systemMessage, /ligar o loop automático/);
});

test('sinal-futuro-curto-tolerado: `em` 1 min à frente (relógio levemente torto) ainda vale como armado', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  sinalLoop(raiz, 'S1', { idadeMs: -60_000 });
  assert.doesNotMatch(stop(raiz).json?.systemMessage ?? '', /ligar o loop automático/);
});

for (const [nome, preparar] of [
  ['sinal-ausente', () => {}],
  ['sinal-ausente-estado', (raiz) => sinalLoop(raiz, 'S1', { estado: 'ausente' })],
  ['sinal-nao-conferivel', (raiz) => sinalLoop(raiz, 'S1', { estado: 'nao_conferivel' })],
  ['sinal-corrompido', (raiz) => sinalLoop(raiz, 'S1', { texto: '{nao-json' })],
  ['sinal-de-outra-sessao-no-arquivo', (raiz) => sinalLoop(raiz, 'S1', { sessaoNoArquivo: 'S9' })],
  ['sinal-velho-3h', (raiz) => sinalLoop(raiz, 'S1', { idadeMs: 3 * 3600_000 })],
  ['sinal-so-de-outra-sessao', (raiz) => sinalLoop(raiz, 'S9')],
  ['sinal-do-futuro-10min (relógio torto: não conferível)', (raiz) => sinalLoop(raiz, 'S1', { idadeMs: -10 * 60_000 })],
]) {
  test(`sinal-nao-arma (${nome}): só o "armado" da PRÓPRIA sessão e fresco vale; o resto avisa ligar o loop`, () => {
    const raiz = repo();
    plano(raiz);
    comOnboarding(raiz);
    preparar(raiz);
    assert.match(stop(raiz).json.systemMessage, /ligar o loop automático/);
  });
}

test('sinal-armado-quieto: com o sinal armado, fresco e da própria sessão, não há aviso de ligar o loop', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  sinalLoop(raiz);
  const r = stop(raiz);
  bloqueia(r, /T1/);
  assert.doesNotMatch(r.json.systemMessage ?? '', /ligar o loop automático/);
});

test('sem-onboarding-sem-aviso-de-loop: sem onboarding o mod nem grava o sinal; o Stop segue como na 2.0, sem pedir o loop', () => {
  const raiz = repo();
  plano(raiz);
  const r = stop(raiz);
  bloqueia(r, /T1/);
  assert.equal(r.json.systemMessage, undefined);
});

test('clear-so-com-wakeup (aprendizado 185): com o pouso pendente, o Stop só manda digitar /clear se o loop está armado; desligado, manda ligar o loop e nunca pede /clear', () => {
  const dono = (arma) => {
    const raiz = repo();
    plano(raiz);
    comOnboarding(raiz);
    pousoDe(raiz);
    if (arma) sinalLoop(raiz);
    return stop(raiz);
  };
  // GM-15 T35 (r.12, D-P13): sem a leitura própria medida não há pedido de /clear, com ou sem o loop armado: nenhum dos dois manda limpar
  for (const arma of [true, false]) assert.doesNotMatch(JSON.stringify(dono(arma).json ?? {}), /\/clear/, `armado=${arma}`);
});

test('clear-so-com-wakeup-contexto-alto: contexto >= X com o loop desligado também não fala em limpar a conversa nem em /clear', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  contextoDe(raiz, 'S1', 61);
  const r = stop(raiz);
  avisa(r, /ligar o loop automático/);
  assert.doesNotMatch(r.json.systemMessage, /\/clear|limpar a conversa/);
});

test('entrega-encerrada-stop-quieto: entrega publicada (PR mergeado) fica muda mesmo com contexto no teto e loop desligado', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  diario(raiz, 'pub', [ev('pub', 1, 'entrega.encerrada', { entrega: 'GM-10', pr: 7, via: 'head', mergeado_em: '2026-11-03T08:00:00.000Z' })]);
  contextoDe(raiz, 'S1', 61);
  mudo(stop(raiz));
  assert.equal(existsSync(avisosDoStop(raiz)), false, 'nada gravado numa entrega encerrada');
});

test('avisos-nao-bloqueiam: trava longa, contexto alto e loop desligado juntos continuam sendo aviso (nunca decision)', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  diario(raiz, 'ci', CI_VERMELHO_HA(60));
  contextoDe(raiz, 'S1', 61);
  const r = stop(raiz);
  assert.equal(r.json.decision, undefined);
  assert.match(r.json.systemMessage, /[Pp]arado há/);
});

test('sinal-na-raiz-principal: o Stop numa worktree lê o sinal do checkout principal (onde o mod o grava), não da worktree', () => {
  const principal = repo('main');
  git(principal, 'commit', '--allow-empty', '-q', '-m', 'i');
  const wt = join(mkdtempSync(join(tmpdir(), 'stop wt ')), 'wt'); // espaço no caminho
  assert.equal(git(principal, 'worktree', 'add', '-q', '-b', 'wt/GM-10-9', wt).status, 0);
  plano(wt);
  comOnboarding(wt);
  assert.match(stop(wt, { cwd: wt }, { cwd: wt, env: { CLAUDE_PROJECT_DIR: wt } }).json.systemMessage, /ligar o loop automático/);
  const caminho = join(principal, '.harness', 'contexto');
  mkdirSync(caminho, { recursive: true });
  writeFileSync(join(caminho, 'loop-dinamico.S2.json'), JSON.stringify({ estado: 'armado', intervalo: 0, dinamico: 1, sessao: 'S2', em: new Date().toISOString() }));
  const r = stop(wt, { cwd: wt, session_id: 'S2' }, { cwd: wt, env: { CLAUDE_PROJECT_DIR: wt } }); // outra sessão: o aviso de S1 (1 vez) não a cala
  avisa(r, /já foi pedida.*T1/); // S1: a ação já foi bloqueada no Stop de S1 (o contador é do repo, não da sessão)
  assert.doesNotMatch(r.json.systemMessage ?? '', /ligar o loop automático/);
});

test('pouso-medido-sem-mod-ativo-avisa-ligar-ou-clear (REQ-POU-4, aprendizado 185; review r1 MAJOR-2): leitura própria fresca + pouso pendente da fronteira, mas o mod não está ativo ⇒ desligado manda ligar o loop antes de limpar; armado manda digitar /clear', () => {
  // Com o diário real, `pendente` (pedidoDeClear) já implica leitura própria e pouso da fronteira, então `modAtivo` só cai por `jaParou`, e o loop.parar
  // que o torna verdadeiro faz o Stop sair antes (pendência `parar` aberta, ou fechada e sem task depois: stop-loop.mjs, bloco do `iParar`).
  // O ramo segue vivo para a falha de `jaParou` (dist fora de sincronia; o try põe modAtivo=false), que é o que este teste exercita.
  // cópia do plugin (gates + mod): o sinal do loop armado é lido por ../../mod/gabarito.mjs a partir do script
  const copia = mkdtempSync(join(tmpdir(), 'stop-plugin-'));
  for (const n of ['dist', 'lib', 'scripts', 'package.json']) cpSync(join(GATES, n), join(copia, 'gates', n), { recursive: true });
  cpSync(join(GATES, '..', 'mod'), join(copia, 'mod'), { recursive: true, filter: (f) => !/[/\\](test|node_modules)$/.test(f) });
  const script = join(copia, 'gates', 'scripts', 'stop-loop.mjs');
  const dpo = join(copia, 'gates', 'dist', 'pouso.js');
  const fonte = readFileSync(dpo, 'utf8');
  const assinatura = /export function jaParou\(eventos\s*\)\s*\{/;
  assert.match(fonte, assinatura);
  writeFileSync(dpo, fonte.replace(assinatura, (m) => `${m} throw new Error('jaParou quebrado');`));
  const cena = (arma) => {
    const raiz = repo();
    plano(raiz);
    comOnboarding(raiz);
    if (arma) sinalLoop(raiz);
    diario(raiz, 's', TASK_APROVADA('s'));
    diario(raiz, 'S1', [ev('S1', 1, 'sessao.pouso', { percent: 61, x: 50 })]);
    contextoDe(raiz, 'S1', 61);
    return stop(raiz, {}, { script });
  };
  const desligado = cena(false);
  avisa(desligado, /pouso pendente; ligar o loop automático .* antes de limpar a conversa/);
  assert.doesNotMatch(desligado.json.systemMessage, /\/clear|aguardando o pouso do mod/);
  const armado = cena(true);
  avisa(armado, /pouso pendente; digite \/clear para retomar em conversa limpa/);
  assert.doesNotMatch(armado.json.systemMessage, /aguardando o pouso do mod/);
});

// ------------------------------------------------------------------------------------- GM-15 T39 (MAJOR-1 do review final, REQ-AUT-1, emendas 22 e 24): o teto que a Sombra decide não para o Stop

const TETO_T1 = () => [
  ev('s', 1, 'task.iniciada', { task: 'T1', papel: 'implementador' }), ev('s', 2, 'task.concluida', { task: 'T1' }),
  ev('s', 3, 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 }),
  ev('s', 4, 'task.iniciada', { task: 'T1', papel: 'correcao' }), ev('s', 5, 'task.concluida', { task: 'T1' }),
  ev('s', 6, 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 }),
];
/** `harness.config.json` em origin/HEAD (a única fonte de `sombra.libera_teto`). */
function comOrigin(raiz, cfg) {
  writeFileSync(join(raiz, 'harness.config.json'), JSON.stringify(cfg));
  git(raiz, 'add', 'harness.config.json');
  git(raiz, 'commit', '-q', '-m', 'chore: config');
  git(raiz, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(raiz, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
}
/** Entrega com T1 no teto (2 rodadas reprovadas), pendências de aprendizado fechadas, com a config de origin dada (`null` = sem origin). */
function noTeto(cfg, extra = [], antes = (e) => e) {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', antes([...TETO_T1(), ...extra]));
  fecharPendenciasNoDiario(entregaDir(raiz), PLANO);
  if (cfg !== null) comOrigin(raiz, cfg);
  return raiz;
}

test('t39-stop-sombra-decide-nao-deixa-parar: libera_teto ligado e sem freio ⇒ block pedindo a pergunta à Sombra; nunca "parou" nem /liberar', () => {
  const raiz = noTeto({ sombra: { libera_teto: true } });
  const r = stop(raiz);
  bloqueia(r, /T1/);
  assert.match(r.json.reason, /sombra\.mjs perguntar --task T1 --libera-teto/);
  assert.doesNotMatch(r.json.reason, /parou|comando do dono|\/gabarito-mestre:liberar/);
});

test('t39-stop-freio-cita-liberar: libera_teto ligado mas com freio (2 abordagens novas sem convergir) ⇒ parada do dono', () => {
  const ciclo = (n, hash, abordagem) => [
    ev('s', n, 'task.reaberta', { task: 'T1', origem: 'sombra', hash, abordagem_nova: abordagem }),
    ev('s', n + 1, 'task.iniciada', { task: 'T1', papel: 'implementador' }), ev('s', n + 2, 'task.concluida', { task: 'T1' }),
    ev('s', n + 3, 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 }),
    ev('s', n + 4, 'task.iniciada', { task: 'T1', papel: 'correcao' }), ev('s', n + 5, 'task.concluida', { task: 'T1' }),
    ev('s', n + 6, 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 }),
  ];
  const hist = [...ciclo(7, 'a'.repeat(64), 'x'), ...ciclo(14, 'b'.repeat(64), 'y')];
  const raiz = noTeto({ sombra: { libera_teto: true } }, hist);
  const r = stop(raiz);
  avisa(r, /parou.*teto de rodadas/);
});

test('t39-stop-flag-desligada-cita-liberar: sem libera_teto em origin (ausente ou false) ⇒ parada do dono; a trava longa manda /liberar', () => {
  const velho = (evs) => evs.map((e, i) => ({ ...e, ts: new Date(Date.now() - (120 - i) * 60_000).toISOString() }));
  for (const cfg of [null, { sombra: { libera_teto: false } }]) {
    const raiz = noTeto(cfg, [], velho);
    const r = stop(raiz);
    avisa(r, /parou.*teto de rodadas/);
    assert.match(r.json.systemMessage, /`\/gabarito-mestre:liberar T1`/);
  }
});

test('t39-costura-cli-real: proxima, Stop, painel e a ponte do mod concordam sobre QUEM decide o teto (Sombra com a flag e sem freio; dono sem a flag)', async () => {
  const { SCRIPT_ORIGEM } = await import('../../mod/gabarito.mjs');
  const { liberaTetoDeOrigin, sombraDecideOTeto } = await import('../dist/loop.js');
  const cli = (raiz, script, args, input) => {
    const r = spawnSync(process.execPath, [join(GATES, 'scripts', script), ...args], { cwd: raiz, input, encoding: 'utf8', env: env({ CLAUDE_PROJECT_DIR: raiz }) });
    let j = null;
    try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
    return { rc: r.status, j, out: r.stdout + r.stderr };
  };
  for (const [rotulo, cfg, sombra] of [['flag ligada, sem freio', { sombra: { libera_teto: true } }, true], ['flag desligada', { sombra: { libera_teto: false } }, false]]) {
    // diário pela cadeia real (`anexar`): o CLI do `proxima` e do painel recusam a cadeia de hash que a fixture crua não tem
    const raiz = repo();
    plano(raiz);
    TETO_T1().forEach((e, i) => assert.equal(anexar(entregaDir(raiz), 's', { ts: new Date(Date.now() - (60 - i) * 1000).toISOString(), autor: 'a', sessao: 's', agente: 'orquestrador', tipo: e.tipo, dados: e.dados }).ok, true));
    fecharPendenciasNoDiario(entregaDir(raiz), PLANO);
    comOrigin(raiz, cfg);
    const p = cli(raiz, 'loop.mjs', ['proxima', '--vivos', '0']);
    // GM-31 T6 (REQ-FIL-1): com a Sombra decidindo o teto o `proxima` devolve `resolver` com o item do teto (a oferta vai nele); com o dono, `parar teto_rodadas` como sempre
    if (sombra) {
      assert.deepEqual([p.j?.acao?.tipo, p.j.acao.itens?.[0]?.tipo, p.j.acao.itens[0].responsavel], ['resolver', 'teto', 'sombra'], `${rotulo}: ${p.out}`);
      assert.equal(p.j.acao.itens[0].liberacao?.oferecer, true, `${rotulo}: proxima ${p.out}`);
    } else {
      assert.equal(p.j?.acao?.motivo, 'teto_rodadas', `${rotulo}: ${p.out}`);
      assert.equal(p.j.acao.liberacao?.oferecer, false, `${rotulo}: proxima ${p.out}`);
    }
    const e = cli(raiz, 'painel.mjs', ['estado', '--entrega', 'GM-10', '--agentes'], JSON.stringify({ session_id: 'S1', agentes: [] }));
    assert.equal(e.j?.ok, true, e.out);
    // o painel só tem PAROU depois do `loop.parar` (que o mod não grava mais quando a Sombra decide); o item do dono (DEPENDE) é a leitura do mesmo fato
    assert.equal((e.j.estado.depende ?? []).filter((i) => i.motivo !== 'nada depende de você').length === 0, sombra, `${rotulo}: painel depende ${JSON.stringify(e.j.estado.depende)}`);
    const s = stop(raiz);
    if (sombra) { bloqueia(s, /sombra\.mjs perguntar --task T1 --libera-teto/); assert.doesNotMatch(s.json.reason, /parou|\/gabarito-mestre:liberar/); } else avisa(s, /parou.*teto de rodadas/);
    const o = spawnSync(process.execPath, ['-e', SCRIPT_ORIGEM], { cwd: raiz, input: JSON.stringify({ url: pathToFileURL(join(GATES, 'lib', 'config.mjs')).href, raiz }), encoding: 'utf8', env: env() });
    const ponte = JSON.parse(o.stdout);
    assert.equal(ponte.ok, true, o.stderr);
    assert.equal(liberaTetoDeOrigin(ponte.origin), sombra, `${rotulo}: ponte do mod ${o.stdout}`);
    const evs = linhasDoDiario(raiz);
    assert.equal(sombraDecideOTeto(PLANO, evs, 'T1', liberaTetoDeOrigin(ponte.origin)), sombra);
  }
});

// ------------------------------------------------------------------------------------- GM-23 T3 (REQ-TETO-1, S16): a recusa da Sombra passa a task ao dono

test('stop-apos-recusa-aponta-lote (P9, REQ-TETO-1): sombra.mjs perguntar+registrar libera:false REAIS ⇒ diário ⇒ loop.mjs proxima REAL (oferecer false, sombra_recusou, lote com /liberar) ⇒ stop-loop.mjs REAL avisa a parada do dono, sem block e sem citar a Sombra', () => {
  const cli = (raiz, script, args, input) => {
    const r = spawnSync(process.execPath, [join(GATES, 'scripts', script), ...args], { cwd: raiz, input, encoding: 'utf8', env: env({ CLAUDE_PROJECT_DIR: raiz }) });
    let j = null;
    try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
    return { rc: r.status, j, out: r.stdout + r.stderr };
  };
  const raiz = repo();
  const PLANO_SPEC = { entrega: 'GM-10', spec: 'spec.md', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'], reqs: ['REQ-A-1'] }] };
  plano(raiz, PLANO_SPEC);
  writeFileSync(join(raiz, 'spec.md'), '**REQ-A-1 Regra.**\n- Dado x, Então y.\n');
  TETO_T1().forEach((e, i) => assert.equal(anexar(entregaDir(raiz), 's', { ts: new Date(Date.now() - (60 - i) * 1000).toISOString(), autor: 'a', sessao: 's', agente: 'orquestrador', tipo: e.tipo, dados: e.dados }).ok, true));
  fecharPendenciasNoDiario(entregaDir(raiz), PLANO_SPEC);
  comOrigin(raiz, { sombra: { libera_teto: true } });
  // antes da recusa: a Sombra decide (controle: o teste não passa por um dono que já era o dono)
  const antes = cli(raiz, 'loop.mjs', ['proxima', '--vivos', '0']);
  // GM-31 T6 (REQ-FIL-1): a Sombra decide o teto ⇒ `resolver` com o item do teto, a oferta nele
  assert.deepEqual([antes.j?.acao?.tipo, antes.j.acao.itens?.[0]?.tipo], ['resolver', 'teto'], antes.out);
  assert.equal(antes.j.acao.itens[0].liberacao?.oferecer, true, antes.out);
  bloqueia(stop(raiz), /sombra\.mjs perguntar --task T1 --libera-teto/);
  const painel = () => cli(raiz, 'painel.mjs', ['estado', '--entrega', 'GM-10', '--agentes'], JSON.stringify({ session_id: 'S1', agentes: [] }));
  const listaLiberar = (e) => (e.j?.estado?.depende ?? []).filter((i) => (i.acoes ?? []).some((a) => a.comando === '/gabarito-mestre:liberar T1'));
  assert.equal(listaLiberar(painel()).length, 0, 'antes da recusa o painel não lista a liberação do dono');
  const p = cli(raiz, 'sombra.mjs', ['perguntar', '--task', 'T1', '--libera-teto']);
  assert.equal(p.rc, 0, p.out);
  const arq = join(raiz, 'resposta-sombra.json');
  writeFileSync(arq, JSON.stringify({ resposta: 'não libera', texto: 'a spec não sustenta outro ciclo', pergunta_enviesada: false, fontes: ['docs/spec.md:3'], libera: false }));
  const reg = cli(raiz, 'sombra.mjs', ['registrar', p.j.hash, arq]);
  assert.equal(reg.rc, 0, reg.out);
  const depois = cli(raiz, 'loop.mjs', ['proxima', '--vivos', '0']);
  assert.equal(depois.j?.acao?.motivo, 'teto_rodadas', depois.out);
  assert.equal(depois.j.acao.liberacao?.oferecer, false, depois.out);
  assert.equal(depois.j.acao.liberacao.motivo, 'sombra_recusou', depois.out);
  assert.ok(typeof depois.j.acao.liberacao.resumo === 'string' && depois.j.acao.liberacao.resumo !== '', 'o resumo vai junto');
  assert.match(JSON.stringify(depois.j.lote ?? depois.j), /\/gabarito-mestre:liberar T1/, `o lote do dono traz a liberação: ${depois.out}`);
  const s = stop(raiz);
  avisa(s, /parou.*teto de rodadas/);
  assert.equal(s.json.decision, undefined, 'a parada do dono não é block');
  assert.doesNotMatch(s.json.systemMessage, /Sombra/);
  const e = painel();
  assert.equal(e.j?.ok, true, e.out);
  assert.equal(listaLiberar(e).length, 1, `o DEPENDE lista a liberação do dono: ${JSON.stringify(e.j.estado.depende)}`);
});

// ------------------------------------------------------------------------------------- GM-15 T39 r1 (MAJOR-1, MINOR-1, MINOR-2)

test('t39-r1-stop-loop-parar-teto-com-sombra-decidindo-nao-silencia: loop.parar{teto_rodadas,T1} (ponte do mod que falhou) + libera_teto em origin ⇒ block pedindo a Sombra, nunca saída vazia', () => {
  const raiz = noTeto({ sombra: { libera_teto: true } }, [ev('s', 7, 'loop.parar', { motivo: 'teto_rodadas', task: 'T1' })]);
  const r = stop(raiz);
  bloqueia(r, /T1/);
  assert.match(r.json.reason, /sombra\.mjs perguntar --task T1 --libera-teto/);
  assert.doesNotMatch(r.json.reason, /comando do dono|\/gabarito-mestre:liberar/);
});

test('t39-r1-stop-loop-parar-teto-sem-flag-segue-silencioso: o mesmo diário com a flag desligada ⇒ o silêncio pós-parar de sempre', () => {
  const raiz = noTeto({ sombra: { libera_teto: false } }, [ev('s', 7, 'loop.parar', { motivo: 'teto_rodadas', task: 'T1' })]);
  mudo(stop(raiz));
});

test('t39-r1-stop-loop-parar-de-outra-task-ou-motivo-segue-silencioso: o silêncio só cai para o parar do MESMO teto/task', () => {
  const raiz = noTeto({ sombra: { libera_teto: true } }, [ev('s', 7, 'loop.parar', { motivo: 'sem_progresso', stops: 3 })]);
  mudo(stop(raiz));
});

test('t39-r1-stop-config-local-ligada-origin-desligada-nao-conta: sombra.libera_teto só em harness.config.json LOCAL ⇒ parada do dono', () => {
  const raiz = noTeto({ sombra: { libera_teto: false } });
  writeFileSync(join(raiz, 'harness.config.json'), JSON.stringify({ sombra: { libera_teto: true } })); // local, sem commit: origin segue desligada
  const r = stop(raiz);
  avisa(r, /parou.*teto de rodadas/);
  assert.doesNotMatch(r.json.systemMessage ?? '', /perguntar --task/);
});

test('t39-r1-stop-nao-conseguiu-com-task-e-flag-ligada-nao-vira-pergunta-a-Sombra: só o teto_rodadas é decisão da Sombra', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [ev('s', 1, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: DONO_S1 }), ev('s', 2, 'task.reaberta', { task: 'T1', origem: 'retomada' }), ev('s', 3, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: DONO_S1 })]); // retomada já gasta ⇒ nao_conseguiu{task:T1}
  fecharPendenciasNoDiario(entregaDir(raiz), PLANO);
  comOrigin(raiz, { sombra: { libera_teto: true } });
  const r = stop(raiz);
  avisa(r, /nao_conseguiu/); // a parada do dono de sempre
  assert.doesNotMatch(JSON.stringify(r.json ?? {}), /perguntar --task|pergunte à Sombra/);
});

// ------------------------------------------------------------------------------------- GM-23 T1: o Stop só bloqueia o que o orquestrador pode executar (STP-1, STP-2, STP-3; S15, S1)

/** `dono.mensagem` como o gatilho de mensagem grava (só hash e tamanho), pela cadeia real do diário. */
function mensagemDoDono(raiz, n = 1) {
  const r = anexar(entregaDir(raiz), 'dono', { ts: new Date(Date.now() - 60_000 + n).toISOString(), autor: 'a', sessao: 'dono', agente: 'dono', tipo: 'dono.mensagem', dados: { sha256: HASH_DONO, chars: 9 } });
  assert.equal(r.ok, true);
}
const DUVIDA = (sessao = 'q', seq = 1) => ev(sessao, seq, 'nota', { tipo: 'duvida', texto: 'qual caminho?', opcoes: ['a', 'b'] });
const RESPOSTA = (sessao, seq, pergunta) => ev(sessao, seq, 'dono.resposta', { pergunta, opcao: 1, rotulo: 'a' });

test('stop-dono-so-avisa (STP-1, S15): só a pendência dono aberta ⇒ systemMessage com o texto de hoje, sem block, na 1ª vez e nas seguintes', () => {
  const raiz = repo();
  plano(raiz);
  mensagemDoDono(raiz);
  for (let i = 0; i < 3; i += 1) {
    const r = stop(raiz);
    avisa(r, /^Loop da entrega GM-10 tem aprendizado pendente: dono dono:1\. Feche com /);
    assert.match(r.json.systemMessage, COMANDO);
  }
  assert.deepEqual(estadoAprender(raiz), { entrega: 'GM-10', avisados: ['dono:1'] });
});

test('stop-dono-e-review-bloqueia (STP-1): dono e review abertas ⇒ block listando as duas; review já avisada e dono nova ⇒ só aviso', () => {
  const raiz = repo();
  comPendenciaReview(raiz);
  mensagemDoDono(raiz);
  bloqueia(stop(raiz), /review s:3, dono dono:1/);
  avisa(stop(raiz), /review s:3, dono dono:1/);
  mensagemDoDono(raiz, 2); // 2ª mensagem: gatilho novo, mas só dono ⇒ não bloqueia
  avisa(stop(raiz), /dono dono:2/);
  const outra = repo();
  comPendenciaReview(outra);
  bloqueia(stop(outra), /review s:3/);
  mensagemDoDono(outra);
  avisa(stop(outra), /dono dono:1/);
});

test('stop-review-bloqueia-igual e stop-parar-mod-bloqueia-igual (STP-1, regressão): pendência não-dono nova ⇒ block, a 2ª só avisa', () => {
  const a = repo();
  comPendenciaReview(a);
  bloqueia(stop(a), /aprendizado pendente: review s:3/);
  avisa(stop(a), /review s:3/);
  const b = repo();
  plano(b);
  diario(b, 's', [...INICIO_T1(), REVIEW_MAJOR()]);
  diario(b, 'mod', [ev('mod', 1, 'loop.parar', { motivo: 'teto_rodadas', task: 'T1' })]);
  bloqueia(stop(b), /parar mod:1/);
  avisa(stop(b), /parar mod:1/);
});

test('stop-duvida-aberta-avisa (STP-2): nota duvida aberta e ação despachar ⇒ aviso com a ação e "aguardando o dono", sem block; o contador anda', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'q', [DUVIDA()]);
  const r1 = stop(raiz);
  avisa(r1, /Loop da entrega GM-10: aguardando o dono.*despache T1 \(implementador\)/);
  assert.equal(contador(raiz).stops, 0);
  avisa(stop(raiz), /aguardando o dono/);
  assert.equal(contador(raiz).stops, 1, 'o aviso conta como Stop sem progresso');
});

test('stop-duvida-aberta-integrar-avisa (STP-2): a mesma regra vale para a ação integrar', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', TASK_APROVADA('s'));
  fecharPendenciasNoDiario(entregaDir(raiz), PLANO);
  diario(raiz, 'q', [DUVIDA()]);
  avisa(stop(raiz), /aguardando o dono.*integre T1/);
});

test('stop-duvida-fechada-bloqueia (STP-2, regressão): a dúvida respondida volta a bloquear como hoje', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'q', [DUVIDA(), RESPOSTA('q', 2, 'q:1')]);
  bloqueia(stop(raiz), /T1/);
});

test('stop-mesma-acao-bloqueia-uma-vez (STP-2, S1): a mesma ação sem progresso bloqueia na 1ª e avisa na 2ª; evento de progresso entre os dois Stops bloqueia de novo', () => {
  const raiz = repo();
  plano(raiz);
  bloqueia(stop(raiz), /T1/);
  const r2 = stop(raiz);
  avisa(r2, /T1/);
  assert.match(r2.json.systemMessage, /já foi pedida/);
  progresso(raiz);
  bloqueia(stop(raiz), /T1/);
});

test('stop-aviso-conta-sem-progresso (STP-2, S1): block, aviso, aviso e o 4º Stop sem progresso grava loop.parar sem_progresso', () => {
  const raiz = repo();
  plano(raiz);
  bloqueia(stop(raiz));
  avisa(stop(raiz), /T1/);
  avisa(stop(raiz), /T1/);
  assert.equal(contador(raiz).stops, 2, 'o contador andou nos dois caminhos');
  assert.equal(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar').length, 0);
  avisa(stop(raiz), /Gravei loop\.parar/);
  const parar = linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar');
  assert.equal(parar.length, 1);
  assert.equal(parar[0].dados.motivo, 'sem_progresso');
});

test('stop-duvida-aberta-conta-sem-progresso (STP-2): com a dúvida aberta o loop.parar sem_progresso sai no mesmo Stop de sempre', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'q', [DUVIDA()]);
  for (let i = 0; i < 3; i += 1) avisa(stop(raiz), /aguardando o dono/);
  avisa(stop(raiz), /Gravei loop\.parar/);
  assert.equal(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar').length, 1);
});

/** Entrega com T1 no teto, a Sombra decide (flag em origin, sem freio) e onboarding: o que o Stop precisa para falar de pouso. */
function tetoComSombra() {
  const raiz = noTeto({ sombra: { libera_teto: true }, fluxo: { ferramenta: 'arquivos', resolvidoEm: '2026-11-01' } });
  sinalLoop(raiz);
  return raiz;
}

test('stop-pouso-teto-sombra-avisa (STP-3, GM-31 T9): pouso pendente e o teto com a Sombra decidindo (o item teto, `resolver`) ⇒ aviso "a fila do orquestrador e da Sombra fica para depois do /clear", sem block', () => {
  const raiz = tetoComSombra();
  pousoDe(raiz);
  contextoDe(raiz, 'S1', 61);
  const r = stop(raiz);
  avisa(r, /pouso pendente; a fila do orquestrador e da Sombra fica para depois do \/clear/);
  assert.doesNotMatch(r.json.systemMessage, /perguntar --task/);
  assert.equal(existsSync(contadorDe(raiz)), false, 'sob pouso pendente o Stop não conta sem progresso');
});

test('stop-noteto-sombra-pede-a-sombra (STP-3, GM-31 T9 r1, decisão da Sombra): contexto no teto sem pouso gravado e a Sombra decidindo o teto da única task ⇒ não há pouso possível: `block` pedindo `perguntar --task T1 --libera-teto` (antes: aviso "aguardando o pouso do mod", cláusula da GM-23 escrita quando o mod negava o Agent da Sombra)', () => {
  const raiz = tetoComSombra();
  contextoDe(raiz, 'S1', 61);
  const r = stop(raiz);
  bloqueia(r, /perguntar --task T1 --libera-teto/);
  assert.doesNotMatch(r.json.reason, /parou|aguardando o pouso/);
});

test('stop-teto-sombra-bloqueia-igual (STP-3, regressão): sem pouso pendente e com o contexto abaixo de X, o block pedindo a Sombra segue', () => {
  const raiz = tetoComSombra();
  contextoDe(raiz, 'S1', 10);
  const r = stop(raiz);
  bloqueia(r, /perguntar --task T1 --libera-teto/);
  const sem = tetoComSombra();
  bloqueia(stop(sem), /perguntar --task T1 --libera-teto/); // sem leitura de contexto nenhuma
});

test('stop-clear-sem-mod-diz-como-ligar (DOC-2): o pedido de /clear sem o mod ganha 1 linha de como ligar o mod; com o mod ativo ela não aparece', () => {
  // o mesmo desvio do teste do aviso de loop desligado: dist/pouso.js com `jaParou` quebrado ⇒ `modAtivo` falso com a leitura própria fresca
  const copia = mkdtempSync(join(tmpdir(), 'stop-plugin-'));
  for (const n of ['dist', 'lib', 'scripts', 'package.json']) cpSync(join(GATES, n), join(copia, 'gates', n), { recursive: true });
  cpSync(join(GATES, '..', 'mod'), join(copia, 'mod'), { recursive: true, filter: (f) => !/[/\\](test|node_modules)$/.test(f) });
  const script = join(copia, 'gates', 'scripts', 'stop-loop.mjs');
  const dpo = join(copia, 'gates', 'dist', 'pouso.js');
  const assinatura = /export function jaParou\(eventos\s*\)\s*\{/;
  writeFileSync(dpo, readFileSync(dpo, 'utf8').replace(assinatura, (m) => `${m} throw new Error('jaParou quebrado');`));
  const cena = (opcoes) => {
    const raiz = repo();
    plano(raiz);
    comOnboarding(raiz);
    sinalLoop(raiz);
    diario(raiz, 's', TASK_APROVADA('s'));
    diario(raiz, 'S1', [ev('S1', 1, 'sessao.pouso', { percent: 61, x: 50 })]);
    contextoDe(raiz, 'S1', 61);
    return stop(raiz, {}, opcoes);
  };
  const sem = cena({ script });
  avisa(sem, /digite \/clear para retomar em conversa limpa/);
  assert.match(sem.json.systemMessage, /Para ligar o mod:.*disableAllHooks.*--safe-mode.*reabra o CLI.*hooks module gabarito-mestre/);
  assert.equal(sem.json.systemMessage.split('\n').length, 1, 'uma só linha de aviso');
  const ativo = cena({});
  avisa(ativo, /aguardando o pouso do mod/);
  assert.doesNotMatch(ativo.json.systemMessage, /Para ligar o mod/);
});

const DESPACHA = { tipo: 'despachar', itens: [{ task: 'T1', papel: 'implementador' }] };

test('stopPodeBloquear (GM-23 T1): cada cláusula derruba só o seu caso', () => {
  const aviso = (motivo) => ({ tipo: 'aviso', motivo });
  // STP-1: só `dono` avisa; uma não-dono nova basta para bloquear
  assert.deepEqual(stopPodeBloquear({ tipo: 'aprendizado', novas: ['dono'] }), aviso('dono_so'));
  assert.deepEqual(stopPodeBloquear({ tipo: 'aprendizado', novas: [] }), aviso('dono_so'));
  assert.deepEqual(stopPodeBloquear({ tipo: 'aprendizado', novas: ['dono', 'review'] }), { tipo: 'block' });
  assert.deepEqual(stopPodeBloquear({ tipo: 'aprendizado', novas: ['parar'] }), { tipo: 'block' });
  // STP-3: pouso pendente e teto
  assert.deepEqual(stopPodeBloquear(DESPACHA, {}), { tipo: 'block' });
  assert.deepEqual(stopPodeBloquear(DESPACHA, { pendente: true }), aviso('pouso_pendente'));
  assert.deepEqual(stopPodeBloquear({ tipo: 'integrar', tasks: ['T1'] }, { pendente: true }), aviso('pouso_pendente'));
  assert.deepEqual(stopPodeBloquear({ tipo: 'resolver', itens: [{ id: 's:1', etapa: 'perguntar' }], junto: null }, { pendente: true }), aviso('pouso_pendente'));
  assert.deepEqual(stopPodeBloquear({ tipo: 'resolver', itens: [{ id: 's:1', etapa: 'perguntar' }], junto: null }, { noTeto: true }), { tipo: 'block' }, 'GM-31 T9 r1: `resolver` no limite é a ação sem pouso possível (o pouso vence a fila): o item é pedido');
  assert.deepEqual(stopPodeBloquear(DESPACHA, { noTeto: true }), aviso('no_teto'));
  assert.deepEqual(stopPodeBloquear({ tipo: 'integrar', tasks: ['T1'] }, { noTeto: true }), { tipo: 'block' }, 'integrar fecha o que já está pronto, mesmo no teto');
  assert.deepEqual(stopPodeBloquear({ tipo: 'despachar', itens: [{ task: 'T1', papel: 'revisor' }] }, { noTeto: true }), { tipo: 'block' }, 'o revisor fecha a fronteira que o pouso espera');
  assert.deepEqual(stopPodeBloquear({ tipo: 'despachar', itens: [{ task: 'T1', papel: 'revisor' }] }, { pendente: true }), aviso('pouso_pendente'));
  // STP-2: dúvida aberta só em despachar e integrar
  assert.deepEqual(stopPodeBloquear(DESPACHA, { duvidaAberta: true }), aviso('duvida_aberta'));
  assert.deepEqual(stopPodeBloquear({ tipo: 'integrar', tasks: ['T1'] }, { duvidaAberta: true }), aviso('duvida_aberta'));
  assert.deepEqual(stopPodeBloquear({ tipo: 'resolver', itens: [{ id: 's:1', etapa: 'perguntar' }], junto: null }, { duvidaAberta: true }), { tipo: 'block' });
  // STP-2 (S1): mesma ação (tipo e itens) já bloqueada ⇒ aviso; outra ação, ou outros itens ⇒ block
  assert.deepEqual(stopPodeBloquear(DESPACHA, { anterior: { acao: chaveDaAcao(DESPACHA) } }), aviso('ja_pedida'));
  assert.deepEqual(stopPodeBloquear(DESPACHA, { anterior: { acao: chaveDaAcao({ tipo: 'despachar', itens: [{ task: 'T2', papel: 'implementador' }] }) } }), { tipo: 'block' });
  assert.deepEqual(stopPodeBloquear(DESPACHA, { anterior: { acao: chaveDaAcao({ tipo: 'despachar', itens: [{ task: 'T1', papel: 'revisor' }] }) } }), { tipo: 'block' });
  assert.deepEqual(stopPodeBloquear(DESPACHA, { anterior: { acao: chaveDaAcao({ tipo: 'integrar', tasks: ['T1'] }) } }), { tipo: 'block' });
  assert.deepEqual(stopPodeBloquear(DESPACHA, { anterior: {} }), { tipo: 'block' });
  assert.deepEqual(stopPodeBloquear(DESPACHA, { anterior: null }), { tipo: 'block' });
});

test('stop-contador-acao-nao-texto-recomeca (leitor do campo `acao`): `acao` que não é texto ⇒ contador corrompido, recomeça com a causa e bloqueia', () => {
  const raiz = repo();
  plano(raiz);
  mkdirSync(join(raiz, '.harness'), { recursive: true });
  writeFileSync(contadorDe(raiz), JSON.stringify({ entrega: 'GM-10', linhas: 0, stops: 2, acao: 7 }));
  const r = stop(raiz);
  bloqueia(r, /T1/);
  assert.match(r.json.systemMessage, /contador corrompido \(formato\)/);
  assert.equal(contador(raiz).stops, 0);
  assert.equal(typeof contador(raiz).acao, 'string');
});

// GM-23 T9 (emenda 9, REQ-PLN-2): o Stop REAL aplica a contenda `serial_com` do `proxima`, com 2 diários (a mesma regra, `tirarContendaExterna`).
// Mutação: tirar a contenda do Stop (o `if (acao?.tipo === 'despachar')` que chama `tirarContendaExterna`) ⇒ os testes "segura" caem.
const { ambiente: ambienteLoop, planoDe: planoLoopDe, g: gLoop } = await import('./_loop-cli-helpers.mjs');
const OUTRA_ENTREGA = 'GM-11';

function ambienteSerial(tasks) {
  const amb = ambienteLoop({ plano: planoLoopDe(tasks) });
  const dir = join(amb.dir, '.harness', 'entregas', OUTRA_ENTREGA);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plano.json'), JSON.stringify(planoLoopDe([{ id: 'T5', deps: [], arquivos: ['src/t5.txt'] }], OUTRA_ENTREGA)));
  const naOutra = (fn) => {
    const volta = gLoop(amb.dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    const existe = gLoop(amb.dir, 'branch', '--list', 'enabler/GM-11-x').trim() !== '';
    gLoop(amb.dir, 'switch', ...(existe ? ['enabler/GM-11-x'] : ['-c', 'enabler/GM-11-x']));
    try { return fn(); } finally { gLoop(amb.dir, 'switch', volta); }
  };
  const ok = (a) => { const r = amb.cli(a); assert.equal(r.rc, 0, `${a.join(' ')} ${r.out}`); };
  return {
    amb,
    inicia: () => naOutra(() => { ok(['abrir', 'T5']); ok(['iniciar', 'T5', 'implementador']); }),
    integra: () => naOutra(() => {
      ok(['abrir', 'T5']); ok(['iniciar', 'T5', 'implementador']);
      amb.commitNaWt('T5', 'src/t5.txt', 'x\n', `feat(${OUTRA_ENTREGA}): trabalho`);
      for (const a of [['concluir', 'T5'], ['iniciar', 'T5', 'revisor'], ['veredito', 'T5', 'APROVADO', '1', '0', '0'], ['integrar', 'T5']]) ok(a);
    }),
    fora: () => {
      naOutra(() => {
        ok(['abrir', 'T5']); ok(['iniciar', 'T5', 'implementador']);
        amb.commitNaWt('T5', 'src/t5.txt', 'x\n', `feat(${OUTRA_ENTREGA}): trabalho`);
        ok(['concluir', 'T5']);
      });
      const w = anexar(dir, 'sessao-x', { ts: '2099-01-01T00:00:00.000Z', autor: 't@t', sessao: 'sessao-x', agente: 'orquestrador', tipo: 'task.fora', dados: { task: 'T5', como: 'cortada', motivo: 'fora do corte', origem: 'sombra', fonte: 'spec:1' } });
      assert.ok(w.ok, JSON.stringify(w));
    },
    stop: () => {
      const s = spawnSync(process.execPath, [SCRIPT], { cwd: amb.dir, input: JSON.stringify({ session_id: '11111111-1111-4111-8111-111111111111', cwd: amb.dir, background_tasks: [] }), encoding: 'utf8', env: { ...amb.env, CLAUDE_PROJECT_DIR: amb.dir }, timeout: 60000 });
      assert.equal(s.status, 0, s.stderr);
      return s.stdout.trim() === '' ? {} : JSON.parse(s.stdout);
    },
    tipos: () => amb.tipos(),
    // altera o autor da 1a linha do diário da outra entrega: JSON segue válido, a cadeia de hash quebra
    quebraHash: () => {
      const arq = readdirSync(dir).filter((n) => n.startsWith('events.')).sort()[0];
      const linhas = readFileSync(join(dir, arq), 'utf8').split('\n');
      const o = JSON.parse(linhas[0]); o.autor = 'outro@x'; linhas[0] = JSON.stringify(o);
      writeFileSync(join(dir, arq), linhas.join('\n'));
    },
  };
}

const T2_SERIAL = { id: 'T2', deps: [], arquivos: ['src/t2.txt'], serial_com: [`${OUTRA_ENTREGA}:T5`] };

test('stop-contenda-segura: task em voo na outra entrega ⇒ nenhum block, nenhum sem_progresso em 5 Stops', () => {
  const e = ambienteSerial([T2_SERIAL]);
  e.inicia();
  assert.equal(e.amb.cli(['proxima']).j.acao.motivo, 'contenda_externa');
  for (let i = 1; i <= 5; i++) {
    const s = e.stop();
    assert.notEqual(s.decision, 'block', `Stop ${i}: ${JSON.stringify(s)}`);
    assert.doesNotMatch(JSON.stringify(s), /despache T2|sem_progresso/, `Stop ${i}`);
  }
  assert.equal(e.tipos().includes('loop.parar'), false, 'sem loop.parar de falsa parada');
});

test('stop-contenda-solta: task da outra entrega integrada, fora ou nunca iniciada ⇒ o Stop volta a dar block para a T2', () => {
  for (const [rotulo, prepara] of [['integrada', (e) => e.integra()], ['fora', (e) => e.fora()], ['nunca-iniciada', () => {}]]) {
    const e = ambienteSerial([T2_SERIAL]);
    prepara(e);
    const s = e.stop();
    assert.equal(s.decision, 'block', `${rotulo}: ${JSON.stringify(s)}`);
    assert.match(s.reason, /T2/, rotulo);
  }
});

test('stop-contenda-diario-alheio-hash-quebrado (GM-23 T9 r2 MAJOR-1): outra task integrada mas cadeia de hash quebrada ⇒ ilegível ⇒ segura, igual ao proxima: sem block nem sem_progresso', () => {
  const e = ambienteSerial([T2_SERIAL]);
  e.integra();
  e.quebraHash();
  const p = e.amb.cli(['proxima']);
  assert.equal(p.j.acao.motivo, 'contenda_externa', JSON.stringify(p.j));
  for (let i = 1; i <= 5; i++) {
    const s = e.stop();
    assert.notEqual(s.decision, 'block', `Stop ${i}: ${JSON.stringify(s)}`);
    assert.doesNotMatch(JSON.stringify(s), /despache T2|sem_progresso/, `Stop ${i}`);
  }
  assert.equal(e.tipos().includes('loop.parar'), false);
});

test('stop-contenda-outra-despachavel: com T1 livre o block continua e cita T1, não a T2 segurada', () => {
  // T2 (segurada) vem ANTES da T1 no plano: a contenda tem de sair antes do corte de slots do Stop (emenda 9: "o block continua para ela").
  const e = ambienteSerial([T2_SERIAL, { id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]);
  e.inicia();
  const s = e.stop();
  assert.equal(s.decision, 'block', JSON.stringify(s));
  assert.match(s.reason, /T1/);
  assert.doesNotMatch(s.reason, /T2/);
});

// ------------------------------------------------------------------------------------- GM-26 T8 (REQ-TOK-1, REQ-POU-1): o Stop pelo limite em tokens
// Mutações T8a e T8b: test/mutacoes/gm26-t8.json.

/** `.harness/contexto/<sessao>.json` como o mod da T7 o grava: com `tokens` e `janela`; `undefined` tira a chave (medindo = `aguardando` sem `percent`). */
const contextoTokens = (raiz, sessao, campos) => {
  mkdirSync(join(raiz, '.harness', 'contexto'), { recursive: true });
  const j = { percent: 10, fonte: 'mod', em: new Date().toISOString(), ...campos };
  for (const k of Object.keys(j)) if (j[k] === undefined) delete j[k];
  writeFileSync(join(raiz, '.harness', 'contexto', `${sessao}.json`), JSON.stringify(j));
};
/** `base.<sessao>.json`, a base que o mod grava no fim do 1º turno. */
const baseTokens = (raiz, sessao, tokens, janela) => {
  mkdirSync(join(raiz, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(raiz, '.harness', 'contexto', `base.${sessao}.json`), JSON.stringify({ tokens, janela, em: new Date().toISOString() }));
};
const MILHAO = 1_000_000;
const BASE_ALTA = { base: 140_000, limite: 150_000, janela: 200_000 };
const CONCLUIDA = (sessao = 's') => TASK_APROVADA(sessao).slice(0, 2); // sem veredito: a ação é o revisor

test('stop-limite-em-tokens (REQ-TOK-1): janela de 1 milhão, 199.999 tokens ⇒ pede o despacho; 200.000 ⇒ no teto, sem block; janela de 200 mil, 100 mil (X = 50 %) ⇒ no teto', () => {
  const cena = (tokens, janela) => {
    const raiz = repo();
    plano(raiz);
    contextoTokens(raiz, 'S1', { tokens, janela, percent: Math.round((tokens * 100) / janela) });
    conversaRegistrada(raiz); // a conversa sem base é suja: o registro tira o `decidido` da frente e deixa só o teto
    return stop(raiz);
  };
  bloqueia(cena(199_999, MILHAO), /T1/);
  avisa(cena(200_000, MILHAO), /contexto no teto, aguardando o pouso do mod/);
  bloqueia(cena(99_999, 200_000), /T1/);
  avisa(cena(100_000, 200_000), /contexto no teto, aguardando o pouso do mod/);
});

test('stop-base-conhecida-sem-veredito-bloqueia (REQ-POU-1): base conhecida e leitura acima do limite, sem fronteira ⇒ o despacho ainda é cobrado (a fronteira atual não pousa)', () => {
  const raiz = repo();
  plano(raiz);
  contextoTokens(raiz, 'S1', { tokens: 160_000, janela: 200_000, percent: 80 }); // limite 150 mil com base 107 mil
  baseTokens(raiz, 'S1', 107_000, 200_000);
  bloqueia(stop(raiz), /T1/);
});

test('stop-aguardando-cobra-o-despacho (REQ-POU-1): leitura medindo (sem percent, ou com valor parcial alto) nunca é teto', () => {
  const sem = repo();
  plano(sem);
  contextoTokens(sem, 'S1', { percent: undefined, aguardando: true });
  bloqueia(stop(sem), /T1/);
  const alto = repo();
  plano(alto);
  contextoTokens(alto, 'S1', { percent: 80, tokens: 400_000, janela: MILHAO, aguardando: true });
  bloqueia(stop(alto), /T1/);
});

test('stop-leitura-velha-nao-e-teto (MINOR 5 da T5): leitura com mais de 120 s não vale: o Stop cobra o despacho, como o proxima', () => {
  const raiz = repo();
  plano(raiz);
  contextoTokens(raiz, 'S1', { tokens: 400_000, janela: MILHAO, percent: 40, em: new Date(Date.now() - 130_000).toISOString() });
  bloqueia(stop(raiz), /T1/);
});

test('stop-conversa-suja-pede-decidido (REQ-POU-1): no limite, sem base e sem conversa.decidida ⇒ o aviso traz o comando decidido, não "aguardando o pouso do mod"; o comando destrava', () => {
  const raiz = repo();
  plano(raiz);
  contextoTokens(raiz, 'S1', { tokens: 250_000, janela: MILHAO, percent: 25 });
  const r = stop(raiz);
  avisa(r, /conversa suja/);
  assert.match(r.json.systemMessage, /loop\.mjs decidido --texto <o que a conversa decidiu>/);
  assert.match(r.json.systemMessage, /loop\.mjs decidido --nada/);
  assert.doesNotMatch(r.json.systemMessage, /aguardando o pouso do mod/);
  // segue a mensagem até o fim: o comando real grava o registro e o Stop passa a dizer que o pouso é do mod
  const d = spawnSync(process.execPath, [LOOP, 'decidido', '--nada', '--entrega', 'GM-10', '--sessao', 'S1'], { cwd: raiz, encoding: 'utf8', env: env({ CLAUDE_PROJECT_DIR: raiz }) });
  assert.equal(d.status, 0, d.stdout + d.stderr);
  avisa(stop(raiz), /contexto no teto, aguardando o pouso do mod/);
});

test('stop-conversa-suja-vizinhos: abaixo do limite não pede decidido; com o revisor pendente o Stop cobra o revisor; base conhecida não é suja', () => {
  const abaixo = repo();
  plano(abaixo);
  contextoTokens(abaixo, 'S1', { tokens: 100_000, janela: MILHAO, percent: 10 });
  bloqueia(stop(abaixo), /T1/);
  const revisor = repo();
  plano(revisor);
  diario(revisor, 's', CONCLUIDA());
  contextoTokens(revisor, 'S1', { tokens: 250_000, janela: MILHAO, percent: 25 });
  bloqueia(stop(revisor), /T1 \(revisor\)/);
  const comBase = repo();
  plano(comBase);
  contextoTokens(comBase, 'S1', { tokens: 250_000, janela: MILHAO, percent: 25 });
  baseTokens(comBase, 'S1', 60_000, MILHAO);
  bloqueia(stop(comBase), /T1/); // base conhecida e sem veredito: nem teto, nem suja
});

test('stop-base-alta-avisa (REQ-POU-1): a base alta repetida (parar) sem revisor nem correção ⇒ aviso com o textoBaseAlta único, sem block, sem contador', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'S0', [ev('S0', 1, 'contexto.base_alta', BASE_ALTA)]);
  diario(raiz, 'S1', [ev('S1', 1, 'contexto.base_alta', BASE_ALTA)]);
  contextoTokens(raiz, 'S1', { tokens: 140_000, janela: 200_000, percent: 70 });
  baseTokens(raiz, 'S1', 140_000, 200_000);
  const r = stop(raiz);
  avisa(r, /parado por base alta/);
  assert.ok(r.json.systemMessage.includes(textoBaseAlta(BASE_ALTA, CONTEXTO_PADRAO)), r.json.systemMessage);
  assert.equal(existsSync(contadorDe(raiz)), false, 'aviso não conta sem progresso');
  // a 1ª base alta (limpar) não é parada: o Stop diz só que o contexto está no teto
  const uma = repo();
  plano(uma);
  diario(uma, 'S1', [ev('S1', 1, 'contexto.base_alta', BASE_ALTA)]);
  contextoTokens(uma, 'S1', { tokens: 140_000, janela: 200_000, percent: 70 });
  baseTokens(uma, 'S1', 140_000, 200_000);
  const u = stop(uma);
  avisa(u, /contexto no teto/);
  assert.doesNotMatch(u.json.systemMessage, /parado por base alta/);
});

test('stop-base-alta-cobra-revisor (REQ-POU-1): com a base em parar, o revisor que fecha a fronteira segue sendo cobrado (block)', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'S0', [ev('S0', 1, 'contexto.base_alta', BASE_ALTA)]);
  diario(raiz, 'S1', [ev('S1', 1, 'contexto.base_alta', BASE_ALTA)]);
  diario(raiz, 's', CONCLUIDA());
  contextoTokens(raiz, 'S1', { tokens: 140_000, janela: 200_000, percent: 70 });
  baseTokens(raiz, 'S1', 140_000, 200_000);
  bloqueia(stop(raiz), /T1 \(revisor\)/);
});

test('stop-import-do-loop-quebrado-avisa-a-causa (MAJOR 1 da T8): sem o loop.mjs o Stop avisa a causa e nunca pede despacho', () => {
  const raiz = repo();
  plano(raiz);
  const script = copiaSemDist(false, readdirSync(join(GATES, 'dist')));
  const r = stop(raiz, {}, { script });
  assert.equal(r.json?.decision, undefined, `não pede despacho: ${JSON.stringify(r.json)}`);
  avisa(r, /loop\.mjs/);
  assert.match(r.json.systemMessage, /contexto|limite|teto/i);
});

test('stop-teto-fracionario (MINOR 4 da T8): o aviso "é hora de limpar" mostra o teto com 1 casa, vindo do limite em tokens', () => {
  const raiz = repo();
  plano(raiz);
  comOnboarding(raiz);
  sinalLoop(raiz);
  // janela de 700 mil: o limite de 200 mil tokens é 28,571… % da janela
  contextoTokens(raiz, 'S1', { tokens: 210_000, janela: 700_000, percent: 30 });
  conversaRegistrada(raiz);
  const r = stop(raiz);
  avisa(r, /é hora de limpar/);
  assert.match(r.json.systemMessage, /\(teto 28\.6 %\)/, r.json.systemMessage);
});

/**
 * A MESMA entrada pelo `proxima` real e pelo Stop real, uma linha por estado da tabela do plano: a decisão de um é a do outro (a regra mora em `contextoDaSessao`, `loop.mjs`).
 * Sai do `proxima`: parar `contexto_base_alto` ⇒ o Stop avisa a base alta; `pousar` (a leitura está no limite), ou despachar sem revisor com leitura no limite ⇒ o Stop avisa o teto; qualquer outro ⇒ o Stop cobra.
 */
{
  const UM = [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }];
  const M = MILHAO;
  const stopDe = (amb) => {
    const r = spawnSync(process.execPath, [SCRIPT], { cwd: amb.dir, input: JSON.stringify({ session_id: 'S1', cwd: amb.dir, background_tasks: [] }), encoding: 'utf8', env: { ...amb.env, CLAUDE_PROJECT_DIR: amb.dir } });
    let j = null;
    try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
    return { rc: r.status, j, err: r.stderr };
  };
  const baseAltaNoDiario = (amb, sessoes) => { const rel = relogioDe(); gravaNoDiario(amb, rel, sessoes.map((sess) => [sess, 'contexto.base_alta', BASE_ALTA])); };
  const concluir = (amb) => { for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(amb.cli(a).rc, 0, a.join(' ')); amb.commitNaWt('T1', 'src/t1.txt'); assert.equal(amb.cli(['concluir', 'T1']).rc, 0); };
  const LINHAS = [
    ['199.999 de 1 milhão, suja', (a) => gravarContextoAmb(a, 'S1', { tokens: 199_999, janela: M }), 'cobra'],
    ['200.000 de 1 milhão, suja sem registro', (a) => gravarContextoAmb(a, 'S1', { tokens: 200_000, janela: M }), 'teto'],
    ['200.000 de 1 milhão, registrada', (a) => { gravarContextoAmb(a, 'S1', { tokens: 200_000, janela: M }); assert.equal(a.cli(['decidido', '--nada', '--sessao', 'S1']).rc, 0); }, 'teto'],
    ['aguardando com 400 mil', (a) => gravarContextoAmb(a, 'S1', { percent: undefined, tokens: 400_000, janela: M, aguardando: true }), 'cobra'],
    ['base 107 mil acima do limite, sem veredito', (a) => { gravarContextoAmb(a, 'S1', { percent: 80, tokens: 160_000, janela: 200_000 }); gravarBaseAmb(a, 'S1', 107_000, 200_000); }, 'cobra'],
    ['base alta repetida, só implementador', (a) => { baseAltaNoDiario(a, ['S0', 'S1']); gravarContextoAmb(a, 'S1', { tokens: 140_000, janela: 200_000 }); gravarBaseAmb(a, 'S1', 140_000, 200_000); }, 'base_alta'],
    ['base alta repetida, com correção pendente', (a) => { concluir(a); mkdirSync(join(a.dir, '.harness', 'worktrees', 'T1', '.tmp-gabarito'), { recursive: true }); writeFileSync(join(a.dir, '.harness', 'worktrees', 'T1', '.tmp-gabarito', 'review-r1.md'), '1. MAJOR x.mjs:1 achado\n'); for (const x of [['iniciar', 'T1', 'revisor'], ['veredito', 'T1', 'REPROVADO', '1', '0', '1']]) { const r = a.cli(x); assert.equal(r.rc, 0, `${x.join(' ')} ${r.out}${r.err}`); } baseAltaNoDiario(a, ['S0', 'S1']); gravarContextoAmb(a, 'S1', { tokens: 140_000, janela: 200_000 }); gravarBaseAmb(a, 'S1', 140_000, 200_000); }, 'cobra'],
    ['base alta repetida, com revisor pendente', (a) => { concluir(a); baseAltaNoDiario(a, ['S0', 'S1']); gravarContextoAmb(a, 'S1', { tokens: 140_000, janela: 200_000 }); gravarBaseAmb(a, 'S1', 140_000, 200_000); }, 'cobra'],
  ];
  for (const [nome, monta, esperado] of LINHAS) {
    test(`stop-igual-ao-proxima: ${nome} ⇒ ${esperado}`, () => {
      const amb = ambiente({ config: CONFIG_PADRAO, plano: planoDe(UM) });
      monta(amb);
      const p = amb.cli(['proxima', '--sessao', 'S1', '--vivos', '0']);
      assert.equal(p.rc, 0, p.out + p.err);
      const a = p.j.acao;
      const noLimite = p.j.sinais.percent !== null && p.j.sinais.percent >= p.j.sinais.x;
      const doProxima = a.tipo === 'parar' && a.motivo === 'contexto_base_alto' ? 'base_alta'
        : a.tipo === 'pousar' || (a.tipo === 'despachar' && noLimite && !a.itens.some((i) => i.papel === 'revisor')) ? 'teto' : 'cobra';
      assert.equal(doProxima, esperado, `o proxima: ${JSON.stringify(a)} ${JSON.stringify(p.j.sinais)}`);
      const s = stopDe(amb);
      assert.equal(s.rc, 0, s.err);
      const doStop = s.j?.decision === 'block' ? 'cobra' : /parado por base alta/.test(s.j?.systemMessage ?? '') ? 'base_alta' : /contexto no teto/.test(s.j?.systemMessage ?? '') ? 'teto' : `outro: ${JSON.stringify(s.j)}`;
      assert.equal(doStop, doProxima, `o Stop: ${JSON.stringify(s.j)}`);
    });
  }
}

/**
 * GM-26 T10, review r2 MAJOR 2 (emenda 10): com a base alta em `parar` o Stop REAL dá a mesma ação do `proxima` REAL, também com leitura acima do limite e base abaixo ou acima dele,
 * com integração, correção e revisão pendentes. A regra mora no `loop.mjs` (`baseNoLimite`, `itensComBaseAlta`); o Stop não tem cópia.
 */
{
  const DOIS = [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }];
  const J = 200_000;
  const stopDe = (amb) => {
    const r = spawnSync(process.execPath, [SCRIPT], { cwd: amb.dir, input: JSON.stringify({ session_id: 'S2', cwd: amb.dir, background_tasks: [] }), encoding: 'utf8', env: { ...amb.env, CLAUDE_PROJECT_DIR: amb.dir } });
    let j = null;
    try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
    return { rc: r.status, j, err: r.stderr };
  };
  const cenario = (fim, base, leitura) => {
    const amb = ambiente({ config: CONFIG_PADRAO, plano: planoDe(DOIS) });
    const ok = (a) => { const r = amb.cli(a); assert.equal(r.rc, 0, `${a.join(' ')} ${r.out}${r.err}`); };
    for (const a of [['abrir', 'T1'], ['abrir', 'T3'], ['iniciar', 'T1', 'implementador']]) ok(a);
    amb.commitNaWt('T1', 'src/t1.txt');
    ok(['concluir', 'T1']);
    if (fim !== 'concluida') {
      ok(['iniciar', 'T1', 'revisor']);
      if (fim === 'reprovada') {
        mkdirSync(join(amb.dir, '.harness', 'worktrees', 'T1', '.tmp-gabarito'), { recursive: true });
        writeFileSync(join(amb.dir, '.harness', 'worktrees', 'T1', '.tmp-gabarito', 'review-r1.md'), '1. MAJOR x.mjs:1 achado\n');
        ok(['veredito', 'T1', 'REPROVADO', '1', '0', '1']);
        amb.fechar();
      } else ok(['veredito', 'T1', 'APROVADO', '1', '0', '0']);
      if (fim === 'integrada') ok(['integrar', 'T1']);
    }
    gravaNoDiario(amb, relogioDe(), ['S1', 'S2'].map((s) => [s, 'contexto.base_alta', BASE_ALTA]));
    gravarContextoAmb(amb, 'S2', { tokens: leitura, janela: J });
    gravarBaseAmb(amb, 'S2', base, J);
    return amb;
  };
  // [nome, fim, base, leitura, o que o proxima e o Stop dizem]
  const LINHAS = [
    ['integrada, base 140 mil < limite < leitura 160 mil', 'integrada', 140_000, 160_000, 'pousar'],
    ['reprovada, base 140 mil < limite < leitura 160 mil', 'reprovada', 140_000, 160_000, 'pousar'],
    ['integrada, base 170 mil >= limite', 'integrada', 170_000, 170_000, 'base_alta'],
    ['aprovada sem integrar, base 170 mil >= limite', 'aprovada', 170_000, 170_000, 'integrar'],
    ['aprovada sem integrar, base 150 mil = limite', 'aprovada', 150_000, 150_000, 'integrar'],
    ['reprovada, base 170 mil >= limite', 'reprovada', 170_000, 170_000, 'correcao'],
    ['concluida (revisor), base 170 mil >= limite', 'concluida', 170_000, 170_000, 'revisor'],
  ];
  for (const [nome, fim, base, leitura, esperado] of LINHAS) {
    test(`stop-igual-ao-proxima-base-alta: ${nome} ⇒ ${esperado}`, () => {
      const amb = cenario(fim, base, leitura);
      const p = amb.cli(['proxima', '--sessao', 'S2', '--vivos', '0']);
      assert.equal(p.rc, 0, p.out + p.err);
      const a = p.j.acao;
      const doProxima = a.tipo === 'pousar' ? 'pousar'
        : a.tipo === 'parar' && a.motivo === 'contexto_base_alto' ? 'base_alta'
        : a.tipo === 'integrar' ? 'integrar'
        : a.tipo === 'despachar' ? a.itens.map((i) => i.papel).join(',') : `outro: ${JSON.stringify(a)}`;
      assert.equal(doProxima, esperado, `o proxima: ${JSON.stringify(a)}`);
      const s = stopDe(amb);
      assert.equal(s.rc, 0, s.err);
      const msg = s.j?.systemMessage ?? '';
      const doStop = /parado por base alta/.test(msg) ? 'base_alta'
        : /contexto no teto/.test(msg) ? 'pousar'
        : s.j?.decision === 'block' ? (/integr/i.test(s.j.reason ?? '') ? 'integrar' : /revis/i.test(s.j.reason ?? '') && !/corre/i.test(s.j.reason ?? '') ? 'revisor' : /corre/i.test(s.j.reason ?? '') ? 'correcao' : `block: ${s.j.reason}`)
        : `outro: ${JSON.stringify(s.j)}`;
      assert.equal(doStop, doProxima, `o Stop: ${JSON.stringify(s.j)}`);
    });
  }
}

/**
 * GM-26 T10, ciclo 2 (review r1 MAJOR 1, emenda 11): o FLUXO REAL entre as conversas. A S1 pousa de verdade (`pousar --sessao S1` grava `sessao.pouso`), o /clear troca o id, a S2 repete a base
 * (>= limite) e o Stop REAL da S2 dá a mesma ação do `proxima` REAL: o pouso já gravado não esconde integrar, correção nem revisão. Nenhum diário montado sem `sessao.pouso`.
 */
{
  const DOIS = [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }];
  const J = 200_000;
  const stopDe = (amb) => {
    const r = spawnSync(process.execPath, [SCRIPT], { cwd: amb.dir, input: JSON.stringify({ session_id: 'S2', cwd: amb.dir, background_tasks: [] }), encoding: 'utf8', env: { ...amb.env, CLAUDE_PROJECT_DIR: amb.dir } });
    let j = null;
    try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
    return { rc: r.status, j, err: r.stderr };
  };
  const fluxoReal = (fim, base, leitura) => {
    const amb = ambiente({ config: CONFIG_PADRAO, plano: planoDe(DOIS) });
    const ok = (a) => { const r = amb.cli(a); assert.equal(r.rc, 0, `${a.join(' ')} ${r.out}${r.err}`); };
    for (const a of [['abrir', 'T1'], ['abrir', 'T3'], ['iniciar', 'T1', 'implementador']]) ok(a);
    amb.commitNaWt('T1', 'src/t1.txt');
    ok(['concluir', 'T1']);
    if (fim !== 'concluida') {
      ok(['iniciar', 'T1', 'revisor']);
      if (fim === 'reprovada') {
        mkdirSync(join(amb.dir, '.harness', 'worktrees', 'T1', '.tmp-gabarito'), { recursive: true });
        writeFileSync(join(amb.dir, '.harness', 'worktrees', 'T1', '.tmp-gabarito', 'review-r1.md'), '1. MAJOR x.mjs:1 achado\n');
        ok(['veredito', 'T1', 'REPROVADO', '1', '0', '1']);
        amb.fechar();
      } else ok(['veredito', 'T1', 'APROVADO', '1', '0', '0']);
      if (fim === 'integrada') ok(['integrar', 'T1']);
    }
    const agora = Date.now();
    const grava = (sessao, tipo, dados, ms) => assert.equal(anexar(amb.entregas, sessao, { ts: new Date(ms).toISOString(), autor: 't@t', sessao, agente: 'orquestrador', tipo, dados }).ok, true);
    grava('S1', 'contexto.base_alta', BASE_ALTA, agora);
    gravarContextoAmb(amb, 'S1', { tokens: leitura, janela: J }, agora + 1);
    gravarBaseAmb(amb, 'S1', base, J, agora + 1);
    ok(['pousar', '--sessao', 'S1']); // o pouso REAL
    const depois = Date.now() + 5;
    grava('S2', 'sessao.inicio', { origem: 'clear' }, depois); // o /clear
    grava('S2', 'contexto.base_alta', BASE_ALTA, depois + 1);
    gravarContextoAmb(amb, 'S2', { tokens: leitura, janela: J }, depois + 2);
    gravarBaseAmb(amb, 'S2', base, J, depois + 2);
    return amb;
  };
  for (const [nome, fim, esperado] of [
    ['aprovada sem integrar', 'aprovada', 'integrar'],
    ['reprovada (correção)', 'reprovada', 'correcao'],
    ['concluída (revisor)', 'concluida', 'revisor'],
    ['nada pendente', 'integrada', 'base_alta'],
  ]) {
    test(`stop-fluxo-real-base-alta: ${nome}, S1 pousou, S2 repete 170 mil >= limite ⇒ o Stop dá ${esperado}, igual ao proxima`, () => {
      const amb = fluxoReal(fim, 170_000, 170_000);
      const p = amb.cli(['proxima', '--sessao', 'S2', '--vivos', '0']);
      assert.equal(p.rc, 0, p.out + p.err);
      const a = p.j.acao;
      const doProxima = a.tipo === 'parar' && a.motivo === 'contexto_base_alto' ? 'base_alta' : a.tipo === 'integrar' ? 'integrar' : a.tipo === 'despachar' ? a.itens.map((i) => i.papel).join(',') : `outro: ${JSON.stringify(a)}`;
      assert.equal(doProxima, esperado, `o proxima: ${JSON.stringify(a)}`);
      const s = stopDe(amb);
      assert.equal(s.rc, 0, s.err);
      const msg = s.j?.systemMessage ?? '';
      const doStop = /parado por base alta/.test(msg) ? 'base_alta'
        : s.j?.decision === 'block' ? (/integr/i.test(s.j.reason ?? '') ? 'integrar' : /corre/i.test(s.j.reason ?? '') ? 'correcao' : /revis/i.test(s.j.reason ?? '') ? 'revisor' : `block: ${s.j.reason}`)
        : `outro: ${JSON.stringify(s.j)}`;
      assert.equal(doStop, esperado, `o Stop: ${JSON.stringify(s.j)}`);
    });
  }

  // GM-26 T10 c3 (review r2 MAJOR 2, emenda 12): base ABAIXO do limite (140 mil < 150 mil) com o pouso real da S1 gravado e a leitura da S2 acima dele (160 mil): o pouso resolve, o proxima diz `pousar`
  // e o Stop dá a MESMA ação (espera o pouso do mod), nunca "integre". Mata a mutação que tira `baseNoLimite` do Stop.
  test('stop-fluxo-real-base-alta-abaixo-do-limite: aprovada sem integrar, S1 pousou, S2 com base 140 mil < limite 150 mil e leitura 160 mil ⇒ o proxima diz pousar e o Stop não manda integrar', () => {
    const amb = fluxoReal('aprovada', 140_000, 160_000);
    const p = amb.cli(['proxima', '--sessao', 'S2', '--vivos', '0']);
    assert.equal(p.rc, 0, p.out + p.err);
    assert.equal(p.j.acao.tipo, 'pousar', `o proxima: ${JSON.stringify(p.j.acao)}`);
    const s = stopDe(amb);
    assert.equal(s.rc, 0, s.err);
    assert.notEqual(s.j?.decision, 'block', `o Stop: ${JSON.stringify(s.j)}`);
    assert.doesNotMatch(JSON.stringify(s.j ?? {}), /integr/i, `o Stop: ${JSON.stringify(s.j)}`);
  });
}

// ───────────────────────────────────────────────────────────── GM-27 T9 (REQ-DNO-1, REQ-DNO-2): o Stop só age pela dona
const DONA = (sessao, extra = {}) => ({ sessao, pid: null, inicio: null, config: 'a'.repeat(12), ...extra });
const INICIA = (sessao, seq, task, dono, extra = {}) => ev(sessao, seq, 'task.iniciada', { task, papel: 'implementador', ...(dono === undefined ? {} : { dono }), ...extra });
const DOIS_T = { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }, { id: 'T2', deps: [], arquivos: ['b.ts'] }] };
const TRES_T = { entrega: 'GM-10', tasks: [...DOIS_T.tasks, { id: 'T3', deps: [], arquivos: ['c.ts'] }] };
const arqFila = (raiz) => join(raiz, '.harness', 'contexto', 'fila.GM-10.json');
/** Todo arquivo de `.harness` com os bytes: o que o Stop não pode mudar. */
function foto(raiz) {
  const fora = {};
  const anda = (d) => {
    for (const n of readdirSync(d).sort()) {
      const c = join(d, n);
      if (statSync(c).isDirectory()) anda(c);
      else fora[c.slice(raiz.length)] = readFileSync(c, 'utf8');
    }
  };
  if (existsSync(join(raiz, '.harness'))) anda(join(raiz, '.harness'));
  return fora;
}
/** Semeia os dois estados que o Stop soma ou grava (a fila e o contador), com bytes que um Stop que os tocasse mudaria. */
function semeiaEstado(raiz) {
  mkdirSync(join(raiz, '.harness', 'contexto'), { recursive: true });
  writeFileSync(arqFila(raiz), JSON.stringify({ turno: 0, itens: { 'loop:1': 0 } }));
  writeFileSync(contadorDe(raiz), JSON.stringify({ entrega: 'GM-10', linhas: 0, stops: 0 }));
}
const lstart = (pid) => execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { PATH: process.env.PATH, LC_ALL: 'C', TZ: 'UTC' } }).trim().replace(/\s+/g, ' ');

test('stop-auxiliar-nao-grava: T1 de outra dona viva e T2 livre, 4 Stops de uma sessão auxiliar: diário, contador e estado da fila com os mesmos bytes, 0 block, e o aviso cita T2', () => {
  const raiz = repo();
  plano(raiz, DOIS_T);
  diario(raiz, 'A', [INICIA('A', 1, 'T1', DONA('A'))]);
  semeiaEstado(raiz);
  const antes = foto(raiz);
  for (let i = 0; i < 4; i += 1) {
    const r = stop(raiz);
    avisa(r, /T2/);
    assert.match(r.json.systemMessage, /T1/);
    assert.match(r.json.systemMessage, /outra sessão/);
  }
  assert.deepEqual(foto(raiz), antes, 'nada em .harness mudou: diário, contador e fila');
  assert.equal(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar').length, 0);
});

test('stop-auxiliar-sem-livre: só a task de outra dona viva em voo: aviso sem ação, sem despache nem reabra, nada gravado', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'A', [INICIA('A', 1, 'T1', DONA('A'))]);
  semeiaEstado(raiz);
  const antes = foto(raiz);
  for (let i = 0; i < 4; i += 1) {
    const r = stop(raiz);
    avisa(r, /T1/);
    assert.doesNotMatch(r.json.systemMessage, /despache|reabra|integre|Gravei/);
  }
  assert.deepEqual(foto(raiz), antes);
});

test('stop-com-minha-e-alheia-segue: T1 de outra dona viva e T2 desta sessão em voo: o Stop segue como sempre (o turno da fila anda, a ação é a da T2)', () => {
  const raiz = repo();
  plano(raiz, DOIS_T);
  diario(raiz, 'A', [INICIA('A', 1, 'T1', DONA('A'))]);
  diario(raiz, 'S1', [INICIA('S1', 1, 'T2', DONA('S1'))]);
  semeiaEstado(raiz);
  const r = stop(raiz);
  avisa(r, /reabra a task T2/);
  assert.doesNotMatch(r.json.systemMessage, /T1/, 'a alheia não é cobrada');
  assert.equal(JSON.parse(readFileSync(arqFila(raiz), 'utf8')).turno, 1, 'marcarTurno rodou: a conversa tem task dela');
});

test('stop-sem-nada-em-voo-igual: T1 integrada, T2 e T3 prontas: o mesmo block, o mesmo contador, e sem_progresso no 4º Stop', () => {
  const raiz = repo();
  plano(raiz, TRES_T);
  diario(raiz, 's', [ev('s', 1, 'task.iniciada', { task: 'T1', papel: 'implementador' }), ev('s', 2, 'task.concluida', { task: 'T1', sha: 'a'.repeat(40) }),
    ev('s', 3, 'review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }), ev('s', 4, 'task.integrada', { task: 'T1', sha: 'b'.repeat(40) })]);
  bloqueia(stop(raiz), /despache T2 \(implementador\)/);
  assert.equal(contador(raiz).stops, 0);
  avisa(stop(raiz), /a ação já foi pedida/);
  avisa(stop(raiz), /a ação já foi pedida/);
  assert.equal(contador(raiz).stops, 2);
  avisa(stop(raiz), /Gravei loop\.parar/);
  assert.deepEqual(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar').map((e) => [e.dados.motivo, e.dados.stops]), [['sem_progresso', 3]]);
});

test('stop-executor-orquestrador-nao-para: task do executor orquestrador, retomada gasta, dona esta sessão: o Stop manda seguir (1 block), nunca para; com a dona morta ela é órfã e para', () => {
  const nasce = (dono) => {
    const raiz = repo();
    plano(raiz);
    diario(raiz, 's', [INICIA('s', 1, 'T1', dono, { executor: 'orquestrador', motivo: 'a guarda barrou' }), ev('s', 2, 'task.reaberta', { task: 'T1', origem: 'retomada' }), INICIA('s', 3, 'T1', dono, { executor: 'orquestrador', motivo: 'a guarda barrou' })]);
    return raiz;
  };
  const minha = nasce(DONA('S1'));
  const r1 = stop(minha);
  bloqueia(r1, /T1/);
  assert.match(r1.json.reason, /\.harness\/worktrees\/T1/);
  assert.doesNotMatch(r1.json.reason, /nao_conseguiu|reabra/);
  for (let i = 0; i < 2; i += 1) { const r = stop(minha); avisa(r, /a ação já foi pedida/); assert.doesNotMatch(r.json.systemMessage, /nao_conseguiu|parou/); }
  assert.equal(linhasDoDiario(minha).filter((e) => e.tipo === 'loop.parar').length, 0);
  const morta = nasce(DONA('B', { pid: 2_000_000_000, inicio: 'Mon Jan  1 00:00:00 2026' }));
  avisa(stop(morta), /nao_conseguiu/);
});

test('stop-continuar-nunca-conta-para-parar: 8 Stops de quem executa a task do orquestrador (dona esta sessão): 1 block, depois só aviso; o contador não avança e nenhum loop.parar é gravado', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [INICIA('s', 1, 'T1', DONA('S1'), { executor: 'orquestrador', motivo: 'a guarda barrou' }), ev('s', 2, 'task.reaberta', { task: 'T1', origem: 'retomada' }), INICIA('s', 3, 'T1', DONA('S1'), { executor: 'orquestrador', motivo: 'a guarda barrou' })]);
  bloqueia(stop(raiz), /T1/);
  const base = contador(raiz).stops;
  for (let i = 0; i < 7; i += 1) {
    const r = stop(raiz);
    avisa(r, /a ação já foi pedida/);
    assert.doesNotMatch(r.json.systemMessage, /parou|sem_progresso/);
    assert.equal(contador(raiz).stops, base, 'o contador não avança com `continuar`');
  }
  assert.equal(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar').length, 0);
});

test('stop-assumir-segue-contando: task em voo sem dono: `assumir` leva 1 block e, sem progresso, o 4º Stop grava loop.parar (a saída de quando o assumir recusa)', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [INICIA('s', 1, 'T1', undefined)]);
  bloqueia(stop(raiz), /assumir/);
  for (let i = 0; i < 2; i += 1) avisa(stop(raiz), /a ação já foi pedida/);
  avisa(stop(raiz), /parou.*sem_progresso/);
  assert.deepEqual(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar').map((e) => [e.dados.motivo, e.dados.stops]), [['sem_progresso', 3]]);
});

test('stop-dona-ilegivel-avisa-sem-decidir: situacoesDasDonas que lança: o Stop avisa a causa, não bloqueia e não grava nada', () => {
  const copia = mkdtempSync(join(tmpdir(), 'stop-dona-'));
  for (const n of ['dist', 'lib', 'scripts', 'package.json']) cpSync(join(GATES, n), join(copia, 'gates', n), { recursive: true });
  cpSync(join(GATES, '..', 'mod'), join(copia, 'mod'), { recursive: true, filter: (f) => !/[/\\](test|node_modules)$/.test(f) });
  const dono = join(copia, 'gates', 'scripts', 'loop-dono.mjs');
  const fonte = readFileSync(dono, 'utf8');
  const assinatura = /export function situacoesDasDonas\(([^)]*)\)\s*\{/;
  assert.match(fonte, assinatura);
  writeFileSync(dono, fonte.replace(assinatura, (m) => `${m} throw Object.assign(new Error('donas quebradas'), { code: 'DONA_QUEBRADA' });`));
  const raiz = repo();
  plano(raiz);
  diario(raiz, 's', [INICIA('s', 1, 'T1', DONA('S1'))]);
  semeiaEstado(raiz);
  const antes = foto(raiz);
  const r = stop(raiz, {}, { script: join(copia, 'gates', 'scripts', 'stop-loop.mjs') });
  avisa(r, /a dona das tasks em voo não pôde ser lida \(DONA_QUEBRADA\); nada decidido/);
  assert.deepEqual(foto(raiz), antes, 'nada é gravado');
});

test('stop-ps-travado-responde-no-prazo: o ps que não responde: o Stop sai bem antes dos 5 s do hook, a dona com processo conta como viva e o aviso diz que a tabela não foi lida', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'A', [INICIA('A', 1, 'T1', DONA('A', { pid: process.pid, inicio: lstart(process.pid) }))]);
  semeiaEstado(raiz);
  const antes = foto(raiz);
  const bin = mkdtempSync(join(tmpdir(), 'stop-ps-'));
  writeFileSync(join(bin, 'ps'), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
  const t0 = Date.now();
  const r = stop(raiz, {}, { env: { PATH: `${bin}:${process.env.PATH}` } });
  const gasto = Date.now() - t0;
  avisa(r, /não pôde ser lida/);
  assert.match(r.json.systemMessage, /T1/);
  assert.ok(gasto < 4000, `o Stop levou ${gasto} ms com o ps travado (o hook vence em 5000)`);
  assert.deepEqual(foto(raiz), antes, 'dona tida como viva: o Stop não gravou nada');
});

test('stop-um-ps: com task em voo o Stop roda 1 ps só, qualquer que seja o número de tasks e de donas', () => {
  const raiz = repo();
  plano(raiz, TRES_T);
  diario(raiz, 'A', [INICIA('A', 1, 'T1', DONA('A', { pid: process.pid, inicio: lstart(process.pid) })), INICIA('A', 2, 'T2', DONA('A')), INICIA('A', 3, 'T3', DONA('S1'))]);
  const bin = mkdtempSync(join(tmpdir(), 'stop-ps-'));
  const log = join(bin, 'ps.log');
  const real = execFileSync('which', ['ps'], { encoding: 'utf8' }).trim();
  writeFileSync(join(bin, 'ps'), `#!/bin/sh\necho x >> '${log}'\nexec ${real} "$@"\n`, { mode: 0o755 });
  writeFileSync(log, '');
  stop(raiz, {}, { env: { PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(readFileSync(log, 'utf8').split('\n').filter(Boolean).length, 1);
});

// ── GM-32 T39 (REQ-DNO-1, backlog 407): a dona sem processo legível no aviso do Stop ──────────────────────────────────────────────────────────
test('stop-dona-sem-processo-cita-a-sessao-e-o-liberar (T39o): o aviso manda `claude --resume <id da dona>` e, para a sessão que acabou, o /liberar do dono; só avisa, nunca bloqueia, nunca grava loop.parar', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'A', [INICIA('A', 1, 'T1', DONA('SX'))]);
  const antes = linhasDoDiario(raiz).length;
  // 8 Stops da sessão S1 (mais que o limite de sem_progresso): sempre aviso, sem block, sem loop.parar
  for (let i = 0; i < 8; i++) {
    const r = stop(raiz);
    avisa(r, /a dona dela é outra sessão viva/);
    assert.match(r.json.systemMessage, /T1: a dona não tem processo legível: volte à sessão dela com `claude --resume SX`/);
    assert.match(r.json.systemMessage, /se ela acabou e há certeza, o dono digita `\/gabarito-mestre:liberar T1` num terminal/);
  }
  assert.equal(linhasDoDiario(raiz).length, antes, 'o Stop não gravou nada no diário');
  assert.deepEqual(linhasDoDiario(raiz).filter((e) => e.tipo === 'loop.parar'), []);
});

test('stop-dona-com-processo-gravado-nao-cita-o-liberar: a dona com pid gravado e a tabela que não se lê segue com o aviso de antes, sem --resume nem liberar', () => {
  const raiz = repo();
  plano(raiz);
  diario(raiz, 'A', [INICIA('A', 1, 'T1', DONA('SX', { pid: process.pid, inicio: 'Mon Jan  1 00:00:00 2024' }))]);
  const r = stop(raiz);
  avisa(r, /a dona dela é outra sessão viva/);
  assert.doesNotMatch(r.json.systemMessage, /--resume|liberar/);
});

test('stop-dona-sem-processo-com-sessao-fora-da-forma: o id que não tem a forma de sessão nunca entra no comando', () => {
  const raiz = repo();
  plano(raiz);
  // o diário real recusa o id torto; o Stop lê o arquivo como está, então a prova é por arquivo montado à mão
  diario(raiz, 'A', [INICIA('A', 1, 'T1', DONA('x y'))]);
  const r = stop(raiz);
  avisa(r, /a dona dela é outra sessão viva/);
  assert.doesNotMatch(r.json.systemMessage, /--resume x|claude --resume/);
  assert.match(r.json.systemMessage, /volte à sessão dela \(o id dela não tem a forma de uma sessão\)/);
});
