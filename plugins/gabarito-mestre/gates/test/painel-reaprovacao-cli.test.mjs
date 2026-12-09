/**
 * GM-23 T17 (REQ-APR-2, S20 = a, consulta Sombra 487fe175): o painel não pede aprovar a versão nova a cada edição da spec ANTES do loop.
 * P9: `aprovar-spec.mjs` real (grava `spec.aprovada`) ⇒ spec editada ⇒ `painel.mjs estado` real. Sem `task.iniciada`: 1 item informativo, sem botão.
 * Com `task.iniciada`: o botão `aprovar a versão nova`, como antes.
 * MA2-a (ignorar `task.iniciada`)       ⇒ cai `painel-spec-editada-com-loop-igual`.
 * MA2-b (manter o botão antes do loop)  ⇒ cai `painel-spec-editada-antes-do-loop`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { raizSegura } from './_raiz-segura.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const HOOK = join(AQUI, '..', 'scripts', 'aprovar-spec.mjs');
const PAINEL = join(AQUI, '..', 'scripts', 'painel.mjs');
const SPEC = 'docs/superpowers/specs/2026-11-12-gm12.md';
const corpo = (v) => `# Painel da GM-12\n\nPBI: GM-12\n\n## seção\n\n${v}\n`;
const TEXTO = 'a spec mudou depois da aprovação: aprove a versão final antes do 1º despacho';
const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function repo() {
  const dir = raizSegura(realpathSync(mkdtempSync(join(tmpdir(), 'reaprova '))));
  g(dir, 'init', '-q', '-b', 'feat/GM-12-painel');
  g(dir, 'config', 'user.email', 't@t.test');
  g(dir, 'config', 'user.name', 't');
  g(dir, 'config', 'commit.gpgsign', 'false');
  mkdirSync(join(dir, 'docs', 'superpowers', 'specs'), { recursive: true });
  writeFileSync(join(dir, SPEC), corpo('v1'));
  const entregas = join(dir, '.harness', 'entregas', 'GM-12');
  mkdirSync(entregas, { recursive: true });
  writeFileSync(join(entregas, 'plano.json'), JSON.stringify({ entrega: 'GM-12', spec: SPEC, tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }] }));
  g(dir, 'add', '-A');
  g(dir, 'commit', '-q', '-m', 'base');
  return { dir, entregas, n: 1 };
}
function aprovar(m) {
  const input = JSON.stringify({ session_id: 'S-dono', cwd: m.dir, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:aprovar', command_args: '', command_source: 'plugin' });
  const r = spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', cwd: m.dir });
  assert.equal(r.status, 0, r.stderr);
  assert.notEqual(JSON.parse(r.stdout || '{}').decision, 'block', r.stdout);
}
const editar = (m, texto) => writeFileSync(join(m.dir, SPEC), texto);
function iniciar(m) {
  const r = diario.append(m.entregas, 'loop', { ts: new Date().toISOString(), autor: 't@t.test', sessao: 'loop', agente: 'orquestrador', tipo: 'task.iniciada', dados: { task: 'T1', papel: 'implementador' } });
  assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
}
function dependeDoPainel(m) {
  const r = spawnSync(process.execPath, [PAINEL, 'estado'], { cwd: m.dir, encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout.split('\n').filter(Boolean)[0]).estado.depende;
}
const aprovacoes = (d) => d.filter((i) => /aprov/.test(i.motivo));

test('painel-spec-editada-antes-do-loop: aprovar, editar várias vezes, sem task.iniciada ⇒ 1 item informativo, sem botão, sem comando', () => {
  const m = repo();
  aprovar(m);
  assert.deepEqual(aprovacoes(dependeDoPainel(m)), [], 'aprovada no sha atual: nada a pedir');
  for (const v of ['v2', 'v3', 'v4']) editar(m, corpo(v));
  const a = aprovacoes(dependeDoPainel(m));
  assert.equal(a.length, 1, JSON.stringify(a));
  assert.equal(a[0].motivo, TEXTO);
  assert.deepEqual(a[0].acoes, []);
  assert.ok(!JSON.stringify(a[0]).includes('/gabarito'), 'o comando fica fora do item');
});

test('painel-spec-editada-com-loop-igual: com task.iniciada o botão da versão nova segue', () => {
  const m = repo();
  aprovar(m);
  iniciar(m);
  editar(m, corpo('v2'));
  const a = aprovacoes(dependeDoPainel(m));
  assert.equal(a.length, 1, JSON.stringify(a));
  assert.equal(a[0].motivo, 'aprovar a versão nova da spec da GM-12');
  assert.deepEqual(a[0].acoes, [{ rotulo: 'aprovar a versão nova', comando: '/gabarito-mestre:aprovar' }]);
});
