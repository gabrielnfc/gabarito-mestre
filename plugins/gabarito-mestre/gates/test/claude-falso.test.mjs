// GM-35 T1 (REQ-GAT-5): o `claude` FALSO (`test/fixtures/gm31/claude`) sem corrida.
// Causa: o falso abria a sessão (spawn) e só depois gravava `sessoes.json`; a sessão lia o arquivo 1 vez e, se chegava antes, nunca tomava a posse.
// SESSÃO REAL NUNCA: roda só o falso, em pasta temporária; todo processo aberto aqui tem teto de vida e é encerrado pelo pid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const CLAUDE = join(AQUI, 'fixtures', 'gm31', 'claude');
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));

function montar() {
  const dir = mkdtempSync(join(tmpdir(), 'gm35-t1-'));
  const settings = join(dir, 'settings.json');
  writeFileSync(settings, JSON.stringify({ env: {} }));
  const vaga = join(dir, 'vaga-falsa.mjs');
  writeFileSync(vaga, "export function tomarOuRenovarPosse(a) { return { posse: true, sessao: a.sessao }; }\n");
  const env = { PATH: process.env.PATH, FAKE_CLAUDE_DIR: dir, FAKE_VAGA_JS: vaga, FAKE_TTL_MS: '30000', FAKE_STOP_MS: '50' };
  const abrir = (extra = {}) => spawnSync(process.execPath, [CLAUDE, '--bg', '--name', 'gm35-t1', '--settings', settings, 'instrucao'], { env: { ...env, ...extra }, encoding: 'utf8' });
  const entradas = () => { try { return JSON.parse(readFileSync(join(dir, 'sessoes.json'), 'utf8')); } catch { return []; } };
  const limpar = () => {
    for (const e of entradas()) { try { process.kill(e.pid, 'SIGTERM'); } catch { /* já saiu */ } }
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, env, abrir, entradas, limpar };
}

async function esperarArquivo(caminho, ms) {
  const fim = Date.now() + ms;
  while (!existsSync(caminho) && Date.now() < fim) await dormir(25);
  return existsSync(caminho);
}

test('falso-espera-a-entrada: com 300 ms entre abrir a sessão e gravar a entrada, a posse é tomada', async () => {
  const a = montar();
  try {
    const r = a.abrir({ FAKE_ATRASO_GRAVAR_MS: '300' });
    assert.equal(r.status, 0, r.stderr);
    const id = r.stdout.trim();
    const hook = join(a.dir, 'hook.jsonl');
    assert.equal(await esperarArquivo(hook, 20000), true, 'a sessão abriu antes da entrada e nunca tomou a posse (hook.jsonl ausente)');
    const linhas = readFileSync(hook, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(linhas.length, 1);
    assert.equal(linhas[0].id, id);
    assert.equal(linhas[0].posse, true);
  } finally { a.limpar(); }
});

test('falso-grava-por-troca: cada gravação de sessoes.json troca o arquivo inteiro (inode novo) e não deixa temporário', () => {
  const a = montar();
  try {
    writeFileSync(join(a.dir, 'modo'), 'sem_hook');
    const r = a.abrir();
    assert.equal(r.status, 0, r.stderr);
    const id = r.stdout.trim();
    const arq = join(a.dir, 'sessoes.json');
    const ino1 = statSync(arq).ino;
    const s = spawnSync(process.execPath, [CLAUDE, 'stop', id], { env: a.env, encoding: 'utf8' });
    assert.equal(s.status, 0, s.stderr);
    const ino2 = statSync(arq).ino;
    assert.notEqual(ino2, ino1, 'a 2ª gravação (stop) escreveu no mesmo arquivo');
    assert.equal(a.entradas()[0].parada, true);
    const r2 = a.abrir();
    assert.equal(r2.status, 0, r2.stderr);
    assert.notEqual(statSync(arq).ino, ino2, 'a 3ª gravação (nova abertura) escreveu no mesmo arquivo');
    assert.equal(a.entradas().length, 2);
    const sobras = readdirSync(a.dir).filter((n) => n.startsWith('sessoes.json') && n !== 'sessoes.json');
    assert.deepEqual(sobras, [], 'sobrou temporário');
  } finally { a.limpar(); }
});

test('falso-sem-entrada-nao-trava: sessão cuja entrada nunca aparece sai no teto de vida, sem posse e sem linha em hook.jsonl', async () => {
  const a = montar();
  try {
    const t0 = Date.now();
    const p = spawn(process.execPath, [CLAUDE, '__sessao', 'sementra', 'hook'], { env: { ...a.env, FAKE_TTL_MS: '1500' }, stdio: 'ignore' });
    const rc = await new Promise((ok) => {
      const guarda = setTimeout(() => { p.kill('SIGKILL'); ok('travou'); }, 20000);
      p.on('exit', (c) => { clearTimeout(guarda); ok(c); });
    });
    assert.equal(rc, 0, 'a sessão sem entrada não saiu no teto de vida');
    assert.ok(Date.now() - t0 >= 1400, 'saiu antes do teto de vida');
    assert.equal(existsSync(join(a.dir, 'hook.jsonl')), false);
  } finally { a.limpar(); }
});
