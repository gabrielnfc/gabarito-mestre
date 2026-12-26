/**
 * GM-34 T1 (REQ-TET-2, #132 item 3): a vez da retomada pelo CLI real. Cada caso copia `scripts`, `lib` e `dist` para uma pasta temporária
 * e roda ESSA cópia contra um repositório descartável: o teste só executa a ação que o `proxima` devolve e relê o diário.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, cpSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const SESSAO = 'S-dono';
const DONA = { sessao: SESSAO, pid: null, inicio: null, config: 'a'.repeat(12) };
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
const PLANO = { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }] };

const INI = ['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA }];
const CON = ['task.concluida', { task: 'T1', sha: 'a'.repeat(40) }];
const REVISOR = ['task.iniciada', { task: 'T1', papel: 'revisor', dono: DONA }];
const RETOMADA = ['task.reaberta', { task: 'T1', origem: 'retomada' }];

let relogio = 0;
const agora = () => (relogio = Math.max(Date.now(), relogio + 1));

/** Repositório descartável com o diário semeado pelo núcleo, e a cópia do CLI fora dele. */
function ambiente(semear) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'retomada-cli-')));
  git(dir, 'init', '-q', '-b', 'enabler/GM-10-teste');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: base');
  writeFileSync(join(dir, 'harness.config.json'), JSON.stringify({ gates: { suites: ["echo '# pass 1'"] } }));
  git(dir, 'add', 'harness.config.json');
  git(dir, 'commit', '-q', '-m', 'chore: config');
  const entregas = join(dir, '.harness', 'entregas', 'GM-10');
  mkdirSync(entregas, { recursive: true });
  writeFileSync(join(entregas, 'plano.json'), JSON.stringify(PLANO));
  for (const [tipo, dados] of semear) {
    const r = diario.append(entregas, 'loop', { ts: new Date(agora()).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados });
    assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
  }
  const copia = realpathSync(mkdtempSync(join(tmpdir(), 'retomada-cli-copia-')));
  for (const pasta of ['scripts', 'lib', 'dist']) cpSync(join(GATES, pasta), join(copia, pasta), { recursive: true });
  cpSync(join(GATES, 'package.json'), join(copia, 'package.json'));
  const cli = (...args) => {
    const r = spawnSync(process.execPath, [join(copia, 'scripts', 'loop.mjs'), ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: SESSAO } });
    let j = null;
    try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
    return { rc: r.status, j, out: r.stdout, err: r.stderr };
  };
  return { dir, cli, eventos: () => diario.ler(entregas) };
}

test('retomada-cli-segue-o-proxima: revisor morto com a retomada gasta antes do último concluir ⇒ proxima dá retomar, o reabrir que ele manda funciona e o revisor volta, com o diário relido', () => {
  const amb = ambiente([INI, RETOMADA, INI, CON, REVISOR]);
  const p = amb.cli('proxima', '--vivos', '0');
  assert.equal(p.rc, 0, p.err);
  assert.deepEqual([p.j.acao.tipo, p.j.acao.task], ['retomar', 'T1'], p.out);
  const r = amb.cli('reabrir', 'T1');
  assert.equal(r.rc, 0, r.out + r.err);
  assert.equal(amb.eventos().filter((e) => e.tipo === 'task.reaberta' && e.dados?.origem === 'retomada').length, 2);
  const d = amb.cli('proxima', '--vivos', '0').j.acao;
  assert.equal(d.tipo, 'despachar', JSON.stringify(d));
  assert.deepEqual(d.itens.map((i) => [i.task, i.papel]), [['T1', 'revisor']]);
});

test('retomada-cli-sem-progresso-para: a mesma morte do revisor sem concluir entre as retomadas ⇒ proxima dá parar nao_conseguiu', () => {
  const amb = ambiente([INI, CON, REVISOR, RETOMADA, REVISOR]);
  const a = amb.cli('proxima', '--vivos', '0').j.acao;
  assert.deepEqual([a.tipo, a.motivo, a.task], ['parar', 'nao_conseguiu', 'T1'], JSON.stringify(a));
});
