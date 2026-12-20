// GM-27 T8 (REQ-DNO-1, REQ-DNO-2): `iniciar` exige a sessão e grava a dona na `task.iniciada`, pelo comando real.
// Sessão real nunca: a "sessão claude" é um processo node de nome `claude-*` (link para o node) que roda o CLI como filho.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { AQUI, SCRIPT, ambiente, novoTmp, planoDe } from './_loop-cli-helpers.mjs';

const hashDaConta = (pasta) => createHash('sha256').update(realpathSync(pasta)).digest('hex').slice(0, 12);

/** O CLI roda como filho de um processo `claude-t8`: a dona é esse processo, com o início lido por `ps` como a regra lê. */
function rodarComoClaude(amb, args, extra = {}) {
  const bin = join(amb.tmpSistema, 'bin-claude');
  mkdirSync(bin, { recursive: true });
  const link = join(bin, 'claude-t8');
  if (!existsSync(link)) symlinkSync(process.execPath, link);
  const embrulho = join(amb.tmpSistema, 'embrulho.mjs');
  writeFileSync(embrulho, `
import { spawnSync, execFileSync } from 'node:child_process';
const [script, ...args] = process.argv.slice(2);
const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: process.env });
const inicio = execFileSync('ps', ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8', env: { PATH: process.env.PATH, LC_ALL: 'C', TZ: 'UTC' } }).trim().replace(/\\s+/g, ' ');
process.stdout.write(JSON.stringify({ pid: process.pid, inicio, rc: r.status, out: r.stdout }));
`);
  const r = spawnSync(link, [embrulho, SCRIPT, ...args], { cwd: amb.dir, encoding: 'utf8', env: { ...amb.env, ...extra } });
  const x = JSON.parse(r.stdout);
  let j = null;
  try { j = JSON.parse(x.out.trim()); } catch { /* fica null */ }
  return { rc: x.rc, j, pid: x.pid, inicio: x.inicio };
}

/** Roda o `iniciar` numa cópia dos scripts cujo `loop-dono.mjs` troca `avisosDoIniciar` pelo texto dado: o `loop.mjs` o junta sem ser tocado. */
function iniciarComAvisosDoIniciar(novaFuncao) {
  const copia = novoTmp('gates-copia-');
  const gates = join(AQUI, '..');
  cpSync(join(gates, 'scripts'), join(copia, 'scripts'), { recursive: true });
  for (const d of ['dist', 'lib']) symlinkSync(join(gates, d), join(copia, d));
  cpSync(join(gates, 'package.json'), join(copia, 'package.json'));
  const arq = join(copia, 'scripts', 'loop-dono.mjs');
  const texto = readFileSync(arq, 'utf8');
  const original = 'export function avisosDoIniciar(_c, _task, _papel) { return []; }';
  assert.ok(texto.includes(original), 'o ponto de aviso mudou de forma');
  writeFileSync(arq, texto.replace(original, novaFuncao));
  const amb = ambiente();
  amb.cli(['abrir', 'T1']);
  return spawnSync(process.execPath, [join(copia, 'scripts', 'loop.mjs'), 'iniciar', 'T1', 'implementador'], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
}

describe('iniciar grava a dona (T8)', () => {
  test('iniciar-grava-a-dona: sessao, pid, inicio e config pelo comando real; o evento segue na sessão loop', () => {
    const amb = ambiente();
    const conta = novoTmp('conta-');
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const r = rodarComoClaude(amb, ['iniciar', 'T1', 'implementador'], { CLAUDE_CODE_SESSION_ID: 'SDONA', CLAUDE_CONFIG_DIR: conta });
    assert.equal(r.rc, 0, JSON.stringify(r.j));
    const e = amb.eventos().find((x) => x.tipo === 'task.iniciada');
    assert.deepEqual(e.dados.dono, { sessao: 'SDONA', pid: r.pid, inicio: r.inicio, config: hashDaConta(conta) });
    assert.equal(e.sessao, 'loop', 'a autoria não muda: a dona vai no campo dono');
    assert.deepEqual(Object.keys(e.dados).sort(), ['dono', 'modelo', 'papel', 'task']);
  });

  test('iniciar-grava-a-dona: --sessao vale como a dona e vence a variável', () => {
    const amb = ambiente();
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const r = amb.cli(['iniciar', 'T1', 'implementador', '--sessao', 'SFLAG'], { extra: { CLAUDE_CODE_SESSION_ID: 'SAMBIENTE' } });
    assert.equal(r.rc, 0, r.out + r.err);
    const e = amb.eventos().find((x) => x.tipo === 'task.iniciada');
    assert.equal(e.dados.dono.sessao, 'SFLAG');
  });

  test('iniciar-grava-a-dona: os 3 papéis gravam a dona', () => {
    const amb = ambiente();
    for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
    amb.commitNaWt('T1', 'src/t1.txt');
    for (const a of [['concluir', 'T1'], ['iniciar', 'T1', 'revisor']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
    // o ciclo reprovado: o achado MAJOR abre a pendência de aprendizado, que `fechar` encerra antes da correção
    mkdirSync(join(amb.wt('T1'), '.tmp-gabarito'), { recursive: true });
    writeFileSync(join(amb.wt('T1'), '.tmp-gabarito', 'review-r1.md'), '- MAJOR a.txt:1 achado\n');
    assert.equal(amb.cli(['veredito', 'T1', 'REPROVADO', '1', '0', '1']).rc, 0);
    amb.fechar();
    const c = amb.cli(['iniciar', 'T1', 'correcao']);
    assert.equal(c.rc, 0, c.out + c.err);
    const iniciadas = amb.eventos().filter((x) => x.tipo === 'task.iniciada');
    assert.deepEqual(iniciadas.map((x) => x.dados.papel), ['implementador', 'revisor', 'correcao']);
    for (const x of iniciadas) assert.equal(x.dados.dono.sessao, 'S1', x.dados.papel);
  });

  test('iniciar-sem-sessao-recusa: rc 1, sessao_ausente, nada gravado (sem flag e sem variável)', () => {
    const amb = ambiente();
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const antes = amb.eventos().length;
    const wts = readdirSync(join(amb.dir, '.harness', 'worktrees')).join(',');
    for (const papel of ['implementador', 'revisor', 'correcao']) {
      const r = amb.cli(['iniciar', 'T1', papel], { extra: { CLAUDE_CODE_SESSION_ID: undefined } });
      assert.equal(r.rc, 1, `${papel}: ${r.out}`);
      assert.equal(r.j.erro, 'sessao_ausente', papel);
    }
    assert.equal(amb.eventos().length, antes);
    assert.equal(readdirSync(join(amb.dir, '.harness', 'worktrees')).join(','), wts);
    // variável inválida (fora do formato de sessão) também não vale como sessão
    const torta = amb.cli(['iniciar', 'T1', 'implementador'], { extra: { CLAUDE_CODE_SESSION_ID: 'a b/c' } });
    assert.equal(torta.j.erro, 'sessao_ausente');
    assert.equal(amb.eventos().length, antes);
  });

  test('processo-ilegivel-grava-nulos: o ps que falha grava pid e inicio nulos juntos, e a dona segue gravada', () => {
    const amb = ambiente();
    const falso = novoTmp('ps-falso-');
    writeFileSync(join(falso, 'ps'), '#!/bin/sh\nexit 2\n', { mode: 0o755 });
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const r = amb.cli(['iniciar', 'T1', 'implementador'], { extra: { PATH: `${falso}:${amb.env.PATH}`, CLAUDE_CODE_SESSION_ID: 'SDONA' } });
    assert.equal(r.rc, 0, r.out + r.err);
    const { dono } = amb.eventos().find((x) => x.tipo === 'task.iniciada').dados;
    assert.equal(dono.pid, null);
    assert.equal(dono.inicio, null);
    assert.equal(dono.sessao, 'SDONA');
    assert.match(dono.config, /^[0-9a-f]{12}$/);
  });

  test('dono-sem-caminho-de-conta: o diário não traz o caminho da pasta de config nem o do clone, só o hash', () => {
    const amb = ambiente();
    const conta = novoTmp('conta-secreta-');
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const r = amb.cli(['iniciar', 'T1', 'implementador'], { extra: { CLAUDE_CONFIG_DIR: conta } });
    assert.equal(r.rc, 0, r.out + r.err);
    const bruto = readdirSync(amb.entregas).filter((n) => n.startsWith('events.')).map((n) => readFileSync(join(amb.entregas, n), 'utf8')).join('\n');
    assert.ok(!bruto.includes(conta), 'o caminho da conta está no diário');
    assert.ok(!bruto.includes(realpathSync(conta)), 'o caminho real da conta está no diário');
    assert.ok(!r.out.includes(conta), 'o caminho da conta está na saída');
    const { dono } = amb.eventos().find((x) => x.tipo === 'task.iniciada').dados;
    assert.equal(dono.config, hashDaConta(conta));
    // outra pasta de config, outro hash
    const outra = novoTmp('conta-outra-');
    const amb2 = ambiente();
    amb2.cli(['abrir', 'T1']);
    amb2.cli(['iniciar', 'T1', 'implementador'], { extra: { CLAUDE_CONFIG_DIR: outra } });
    assert.notEqual(amb2.eventos().find((x) => x.tipo === 'task.iniciada').dados.dono.config, dono.config);
  });

  test('dono-config-pelo-caminho-real: a pasta de config dada por link tem o mesmo hash da pasta real', () => {
    const amb = ambiente();
    const real = novoTmp('conta-real-');
    const link = join(novoTmp('conta-link-'), 'conta');
    symlinkSync(real, link);
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const r = amb.cli(['iniciar', 'T1', 'implementador'], { extra: { CLAUDE_CONFIG_DIR: link } });
    assert.equal(r.rc, 0, r.out + r.err);
    const { dono } = amb.eventos().find((x) => x.tipo === 'task.iniciada').dados;
    assert.equal(dono.config, hashDaConta(real));
    assert.notEqual(dono.config, createHash('sha256').update(link).digest('hex').slice(0, 12), 'o hash do link é outro: o do caminho real é que vale');
  });

  test('publicada-nao-muda: com a sessão só no ambiente, o iniciar recusa a entrega publicada como sem ela, e o evento segue em loop', () => {
    const PR = ['fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero: 7, estado: 'mergeado', branch: 'enabler/GM-10-loop' } }];
    for (const sessao of ['S1', undefined]) {
      const amb = ambiente();
      assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
      writeFileSync(join(amb.entregas, 'plano.json'), JSON.stringify(planoDe([])));
      amb.semear([PR]);
      const antes = amb.eventos().length;
      const r = amb.cli(['iniciar', 'T1', 'implementador'], { extra: { CLAUDE_CODE_SESSION_ID: sessao } });
      assert.equal(r.j?.erro, 'entrega_publicada', `${sessao}: ${r.out}`);
      assert.equal(amb.eventos().length, antes);
    }
    // e quando não é publicada, a sessão do ambiente não muda a autoria
    const amb = ambiente();
    amb.cli(['abrir', 'T1']);
    assert.equal(amb.cli(['iniciar', 'T1', 'implementador']).rc, 0);
    assert.equal(amb.eventos().find((x) => x.tipo === 'task.iniciada').sessao, 'loop');
  });

  test('proxima-igual-com-dono-gravado: a task em voo com dono dá a mesma resposta do `proxima` que a sem dono (T8 não muda o núcleo)', () => {
    const ambA = ambiente();
    ambA.cli(['abrir', 'T1']);
    assert.equal(ambA.cli(['iniciar', 'T1', 'implementador']).rc, 0);
    const comDono = ambA.cli(['proxima']);
    assert.ok(ambA.eventos().find((x) => x.tipo === 'task.iniciada').dados.dono);
    // o mesmo estado, com o evento da 2.7.2 (sem dono)
    const ambB = ambiente();
    ambB.cli(['abrir', 'T1']);
    const evA = ambA.eventos().find((x) => x.tipo === 'task.iniciada');
    const { dono: _d, ...semDono } = evA.dados;
    ambB.semear([['task.iniciada', semDono]]);
    const semDonoR = ambB.cli(['proxima']);
    assert.equal(comDono.rc, semDonoR.rc);
    assert.deepEqual(comDono.j, semDonoR.j);
  });

  test('iniciar-leva-o-aviso-do-ponto: o que avisosDoIniciar devolver entra no aviso do iniciar (e vazio não deixa aviso nenhum)', () => {
    const amb = ambiente();
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const limpo = amb.cli(['iniciar', 'T1', 'implementador']);
    assert.equal(limpo.rc, 0, limpo.out + limpo.err);
    assert.equal(limpo.j.aviso, undefined, 'o ponto de aviso vazio não deixa aviso');
    const r = iniciarComAvisosDoIniciar("export function avisosDoIniciar(_c, task, papel) { return [`aviso do ponto ${task} ${papel}`]; }");
    const j = JSON.parse(r.stdout.trim());
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(j.aviso?.includes('aviso do ponto T1 implementador'), JSON.stringify(j));
  });

  test('iniciar-aviso-que-lanca-nao-vaza: o ponto de aviso que lança não derruba o iniciar nem leva o texto da exceção (caminho) para a saída; entra 1 aviso fixo', () => {
    const segredo = '/Users/alguem/conta-secreta/clone';
    const r = iniciarComAvisosDoIniciar(`export function avisosDoIniciar() { throw new Error('falhou em ${segredo}'); }`);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(!r.stdout.includes(segredo) && !r.stderr.includes(segredo), 'o texto da exceção saiu');
    const j = JSON.parse(r.stdout.trim());
    assert.ok(j.aviso.some((a) => /aviso do iniciar indispon/.test(a)), JSON.stringify(j));
    assert.equal(j.erro, undefined);
  });
});
