/**
 * GM-23 T12, REQ-APR-1 (D-23-7, A1): o dono vê que a aprovação sem `plano.json` foi gravada e o próximo passo.
 * P9: o hook real `aprovar-spec.mjs` por stdin ⇒ diário ⇒ `loop.mjs proxima` real, em repositório git descartável.
 * MUTAÇÕES: MA1-a (o `proxima` sem `aprovacao`) ⇒ cai `proxima-sem-plano-cita-aprovacao`; MA1-b (citar aprovação de sha antigo como vigente)
 * ⇒ cai `proxima-sem-plano-spec-mudou`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { raizSegura } from './_raiz-segura.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = join(GATES, 'scripts', 'aprovar-spec.mjs');
const LOOP = join(GATES, 'scripts', 'loop.mjs');
const SKILL = join(GATES, '..', 'skills', 'aprovar', 'SKILL.md');
const SPEC = 'docs/superpowers/specs/s.md';
const sha = (t) => createHash('sha256').update(t).digest('hex');
const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });

/** Repo na branch da entrega GM-10, sem plano.json, com a única spec `PBI: GM-10`. */
function repo(texto = '# S\n\nPBI: GM-10\n\nv1\n') {
  const dir = raizSegura(realpathSync(mkdtempSync(join(tmpdir(), 'aprsp-'))));
  git(dir, 'init', '-q', '-b', 'enabler/GM-10-teste');
  mkdirSync(join(dir, 'docs', 'superpowers', 'specs'), { recursive: true });
  writeFileSync(join(dir, SPEC), texto);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: base');
  return dir;
}
const aprovar = (dir) => {
  const entrada = { session_id: 'S-dono', cwd: dir, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:aprovar', command_args: '', command_source: 'plugin' };
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(entrada), encoding: 'utf8', cwd: dir });
  return JSON.parse(r.stdout);
};
const proxima = (dir) => {
  const r = spawnSync(process.execPath, [LOOP, 'proxima', '--vivos', '0'], { cwd: dir, encoding: 'utf8' });
  return { rc: r.status, j: JSON.parse(r.stdout.trim()) };
};

test('proxima-sem-plano-cita-aprovacao: aprovada a spec atual sem plano.json, o proxima diz spec, sha, quando e o próximo passo; erro e rc de sempre', () => {
  const dir = repo();
  assert.ok(aprovar(dir).systemMessage);
  const { rc, j } = proxima(dir);
  assert.equal(rc, 1);
  assert.equal(j.ok, false);
  assert.equal(j.erro, 'plano_ausente');
  assert.deepEqual(Object.keys(j.aprovacao).sort(), ['em', 'sha256', 'spec']);
  assert.equal(j.aprovacao.spec, SPEC);
  assert.equal(j.aprovacao.sha256, sha('# S\n\nPBI: GM-10\n\nv1\n'));
  assert.match(j.aprovacao.em, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(j.proximo, 'escrever o plano.json da entrega e rodar proxima de novo');
  assert.match(j.mensagem, /plano\.json não existe/, 'a mensagem de hoje fica');
  assert.ok(j.mensagem.includes(`spec ${SPEC} aprovada em ${j.aprovacao.em} (sha256 ${j.aprovacao.sha256.slice(0, 12)}…); próximo passo: o plano`), j.mensagem);
  assert.equal(j.mensagem.includes('\n'), false, 'a aprovação é 1 linha');
  assert.equal(existsSync(join(dir, '.harness', 'entregas', 'GM-10', 'plano.json')), false, 'o proxima não cria plano');
});

test('proxima-sem-plano-spec-mudou: a spec mudou depois da aprovação ⇒ aprovacao null, nunca o sha antigo como vigente', () => {
  const dir = repo();
  aprovar(dir);
  writeFileSync(join(dir, SPEC), '# S\n\nPBI: GM-10\n\nv2 mudou\n');
  const { rc, j } = proxima(dir);
  assert.equal(rc, 1);
  assert.equal(j.erro, 'plano_ausente');
  assert.equal(j.aprovacao, null);
  assert.equal(j.proximo, undefined);
  assert.match(j.mensagem, /plano\.json não existe/);
  assert.match(j.mensagem, /spec mudou depois da aprovação/);
  assert.doesNotMatch(j.mensagem, /aprovada em/);
  // aprovar de novo a v2 volta a citar, com o sha novo
  aprovar(dir);
  assert.equal(proxima(dir).j.aprovacao.sha256, sha('# S\n\nPBI: GM-10\n\nv2 mudou\n'));
});

test('proxima-sem-plano-sem-aprovacao-erro-igual: sem spec.aprovada o erro é o de hoje, com aprovacao null e `spec não aprovada`', () => {
  const dir = repo();
  const { rc, j } = proxima(dir);
  assert.equal(rc, 1);
  assert.equal(j.ok, false);
  assert.equal(j.erro, 'plano_ausente');
  assert.equal(j.aprovacao, null);
  assert.equal(j.proximo, undefined);
  assert.match(j.mensagem, /^\.harness\/entregas\/GM-10\/plano\.json não existe: sem plano\.json não há loop para esta entrega; spec não aprovada$/);
});

test('skill-aprovar-relata-aprovacao: o passo 1 manda relatar a `aprovacao` e o `proximo` do CLI; a proibição virou "não afirme sem o CLI"', () => {
  const t = readFileSync(SKILL, 'utf8');
  assert.doesNotMatch(t, /Não afirme que (aprovou|gravou)/);
  assert.match(t, /não afirme sem o CLI/i);
  assert.match(t, /plano_ausente/);
  assert.match(t, /`aprovacao`/);
  assert.match(t, /aprovação gravada \(spec, sha\)/);
  assert.match(t, /`proximo`/);
});

/** Sessão na principal (branch GM-9), spec `PBI: GM-10` só na worktree da branch da entrega GM-10. */
function faixa() {
  const dir = raizSegura(realpathSync(mkdtempSync(join(tmpdir(), 'aprsp-f-'))));
  git(dir, 'init', '-q', '-b', 'enabler/GM-9-produto');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: base');
  mkdirSync(join(dir, '.harness', 'entregas', 'GM-10'), { recursive: true });
  const wt = join(dir, '.harness', 'worktrees', 'faixa');
  git(dir, 'worktree', 'add', '-q', '-b', 'enabler/GM-10-eng', wt);
  mkdirSync(join(wt, 'docs', 'superpowers', 'specs'), { recursive: true });
  writeFileSync(join(wt, SPEC), '# G\n\nPBI: GM-10\n\nfaixa\n');
  return { dir, wt };
}
const hookArg = (dir, arg) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: 'S', cwd: dir, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:aprovar', command_args: arg, command_source: 'plugin' }), encoding: 'utf8', cwd: dir });
const proximaArgs = (dir, ...extra) => {
  const r = spawnSync(process.execPath, [LOOP, 'proxima', '--vivos', '0', ...extra], { cwd: dir, encoding: 'utf8' });
  return JSON.parse(r.stdout.trim());
};

test('aprovar-com-argumento-de-outra-branch-proxima: `/aprovar GM-10` dado da principal ⇒ `proxima --entrega GM-10` mostra a aprovação', () => {
  const { dir, wt } = faixa();
  assert.ok(JSON.parse(hookArg(dir, 'GM-10').stdout).systemMessage);
  const j = proximaArgs(dir, '--entrega', 'GM-10');
  assert.equal(j.erro, 'plano_ausente');
  assert.equal(j.aprovacao?.spec, SPEC, JSON.stringify(j));
  assert.equal(j.aprovacao.sha256, sha('# G\n\nPBI: GM-10\n\nfaixa\n'));
  // spec mudou na worktree da faixa ⇒ null com o motivo certo
  writeFileSync(join(wt, SPEC), '# G\n\nPBI: GM-10\n\nmudou\n');
  assert.match(proximaArgs(dir, '--entrega', 'GM-10').mensagem, /spec mudou depois da aprovação/);
});

test('proxima-sem-plano-spec-ausente: spec sumida ⇒ "ausente ou ilegível", nunca "mudou"', () => {
  const { dir, wt } = faixa();
  hookArg(dir, 'GM-10');
  spawnSync('rm', [join(wt, SPEC)]);
  const j = proximaArgs(dir, '--entrega', 'GM-10');
  assert.equal(j.aprovacao, null);
  assert.match(j.mensagem, /ausente ou ilegível/);
  assert.doesNotMatch(j.mensagem, /mudou depois/);
});

test('aprovar-sem-argumento-lista-pendentes: lista sem aprovação vigente (inclui spec mudada), sem diário ilegível', () => {
  const { dir, wt } = faixa();
  hookArg(dir, 'GM-10');
  writeFileSync(join(wt, SPEC), '# G\n\nPBI: GM-10\n\nmudou\n');
  git(dir, 'checkout', '-q', '-b', 'trabalho');
  // GM-11: diário ilegível
  mkdirSync(join(dir, '.harness', 'entregas', 'GM-11'), { recursive: true });
  writeFileSync(join(dir, '.harness', 'entregas', 'GM-11', 'events.x.jsonl'), '{lixo\n');
  mkdirSync(join(dir, '.harness', 'entregas', 'GM-13'), { recursive: true });
  // GM-14: encerrada (sem spec.aprovada)
  mkdirSync(join(dir, '.harness', 'entregas', 'GM-14'), { recursive: true });
  const enc = diario.append(join(dir, '.harness', 'entregas', 'GM-14'), 'S', { ts: '2026-01-01T00:00:00.000Z', autor: 'a', sessao: 'S', agente: 'orquestrador', tipo: 'entrega.encerrada', dados: { entrega: 'GM-14', pr: 5, via: 'dono', mergeado_em: '2026-01-01T00:00:00.000Z' } });
  assert.equal(enc.ok, true, JSON.stringify(enc));
  const r = JSON.parse(spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: 'S', cwd: dir, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:aprovar', command_args: '', command_source: 'plugin' }), encoding: 'utf8', cwd: dir }).stdout);
  const t = JSON.stringify(r);
  assert.match(t, /GM-10 /, t);
  assert.match(t, /GM-13 /, t);
  assert.doesNotMatch(t, /GM-11 /, t);
  assert.doesNotMatch(t, /GM-14 /, t);
});
