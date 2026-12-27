// GM-32 T46 r1 (MAJOR 2): o script REAL da ponte de versões do mod contra um installed_plugins.json montado no TMPDIR (CLAUDE_CONFIG_DIR).
// O runner do mod não roda processo, por isso o teste mora aqui (node:test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCRIPT_VERSOES } from '../../mod/gabarito.mjs';

// GM-36 T3 (REQ-MIU-1, #165): o script devolve também o processo (o pai do node, que é o Claude Code, e o início dele), lido só quando as duas versões diferem.
// O pai do node que o `spawnSync` abre é este processo de teste.
const INICIO_DESTE_PROCESSO = execFileSync('ps', ['-o', 'lstart=', '-p', String(process.pid)], { encoding: 'utf8', env: { PATH: process.env.PATH, LC_ALL: 'C', TZ: 'UTC' } }).trim().replace(/\s+/g, ' ');
const ESTE_PROCESSO = { ppid: process.pid, inicio: INICIO_DESTE_PROCESSO };

const ent = (scope, cache, v, projectPath) => ({ scope, installPath: join(cache, v), version: v, ...(projectPath === undefined ? {} : { projectPath }) });

/** Monta cache (2.8.0 e 2.8.1), registro e roda o script; `raiz` = a 2.8.0 que a sessão carregou. */
function rodar(entradas, { ilegivel = false, semPlugin = false, cwdPorLink = false, env = {}, ps = null, limiteMs = 60000, semCarregada = false } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm32-t46-')));
  const cache = join(base, 'cache'), proj = join(base, 'proj'), outro = join(base, 'outro'), cfg = join(base, 'cfg');
  mkdirSync(proj); mkdirSync(outro);
  mkdirSync(join(cfg, 'plugins'), { recursive: true });
  const link = join(base, 'link-proj'); symlinkSync(proj, link); // mesmo diretorio, string diferente
  for (const v of ['2.8.0', '2.8.1']) { mkdirSync(join(cache, v, '.claude-plugin'), { recursive: true }); writeFileSync(join(cache, v, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: v })); }
  if (semCarregada) rmSync(join(cache, '2.8.0', '.claude-plugin', 'plugin.json'));
  const arq = join(cfg, 'plugins', 'installed_plugins.json');
  if (ilegivel) writeFileSync(arq, '{ nao e json');
  else if (!semPlugin) writeFileSync(arq, JSON.stringify({ version: 2, plugins: { 'gabarito-mestre@gm': entradas(cache, proj, outro, link) } }));
  // `ps` falso no PATH: grava cada chamada e devolve o que o teste manda (`null` ⇒ o `ps` de verdade)
  const chamadas = join(base, 'ps-chamadas');
  const bin = join(base, 'bin');
  mkdirSync(bin);
  if (ps !== null) {
    writeFileSync(join(bin, 'ps'), `#!/bin/sh\necho "$LC_ALL $TZ $*" >> '${chamadas}'\n${ps}\n`);
    chmodSync(join(bin, 'ps'), 0o755);
  } else {
    const real = execFileSync('sh', ['-c', 'command -v ps'], { encoding: 'utf8' }).trim();
    writeFileSync(join(bin, 'ps'), `#!/bin/sh\necho "$LC_ALL $TZ $*" >> '${chamadas}'\nexec ${real} "$@"\n`);
    chmodSync(join(bin, 'ps'), 0o755);
  }
  const t0 = Date.now();
  const r = spawnSync('node', ['-e', SCRIPT_VERSOES], { input: JSON.stringify({ raiz: join(cache, '2.8.0'), cwd: cwdPorLink ? link : proj }), env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDE_CONFIG_DIR: cfg, ...env }, encoding: 'utf8', timeout: limiteMs });
  const gastoMs = Date.now() - t0;
  assert.equal(r.status, 0, r.stderr);
  const saida = JSON.parse(r.stdout);
  let lidas = [];
  try { lidas = readFileSync(chamadas, 'utf8').trim().split('\n'); } catch { /* nenhuma chamada */ }
  Object.defineProperty(saida, 'chamadasDoPs', { value: lidas, enumerable: false }); // fora da comparação por forma
  Object.defineProperty(saida, 'gastoMs', { value: gastoMs, enumerable: false });
  return saida;
}

test('recarga-registro-user-e-outro-repo-depois: user 2.8.1 + project de outro repo 2.8.0 depois => instalada 2.8.1 (dispara)', () => {
  assert.deepEqual(rodar((c, p, o) => [ent('user', c, '2.8.1'), ent('project', c, '2.8.0', o)]), { carregada: '2.8.0', instalada: '2.8.1', processo: ESTE_PROCESSO });
});
test('recarga-registro-outro-repo-mais-novo: user 2.8.0 + project de outro repo 2.8.1 => instalada 2.8.0 (nao dispara)', () => {
  assert.deepEqual(rodar((c, p, o) => [ent('user', c, '2.8.0'), ent('project', c, '2.8.1', o)]), { carregada: '2.8.0', instalada: '2.8.0', processo: null });
});
test('recarga-registro-project-deste-repo: project deste repo 2.8.1 + user 2.8.0 => instalada 2.8.1, em qualquer ordem', () => {
  assert.equal(rodar((c, p) => [ent('user', c, '2.8.0'), ent('project', c, '2.8.1', p)]).instalada, '2.8.1');
  assert.equal(rodar((c, p) => [ent('project', c, '2.8.1', p), ent('user', c, '2.8.0')]).instalada, '2.8.1');
});
test('recarga-registro-so-user: so user 2.8.1 => instalada 2.8.1', () => {
  assert.equal(rodar((c) => [ent('user', c, '2.8.1')]).instalada, '2.8.1');
});
test('recarga-registro-ilegivel: arquivo ilegivel ou sem a entrada => instalada nula', () => {
  assert.equal(rodar(() => [], { ilegivel: true }).instalada, null);
  assert.equal(rodar(() => [], { semPlugin: true }).instalada, null);
});
test('recarga-registro-ambiguo: duas entradas user ou escopo estranho => instalada nula', () => {
  assert.equal(rodar((c) => [ent('user', c, '2.8.1'), ent('user', c, '2.8.0')]).instalada, null);
  assert.equal(rodar((c) => [ent('local', c, '2.8.1')]).instalada, null);
});
test('recarga-registro-escopo-estranho-junto-de-user: local deste repo 2.8.0 + user 2.8.1, ou escopo desconhecido + user 2.8.1 => instalada nula', () => {
  assert.equal(rodar((c, p) => [ent('local', c, '2.8.0', p), ent('user', c, '2.8.1')]).instalada, null);
  assert.equal(rodar((c, p) => [ent('user', c, '2.8.1'), ent('local', c, '2.8.0', p)]).instalada, null);
  assert.equal(rodar((c) => [ent('managed', c, '2.8.0'), ent('user', c, '2.8.1')]).instalada, null);
});
test('recarga-registro-realpath: projectPath por symlink do cwd (e o cwd por symlink do projectPath) casam; symlink para outro repo nao', () => {
  assert.equal(rodar((c, p, o, l) => [ent('user', c, '2.8.0'), ent('project', c, '2.8.1', l)]).instalada, '2.8.1');
  assert.equal(rodar((c, p) => [ent('user', c, '2.8.0'), ent('project', c, '2.8.1', p)], { cwdPorLink: true }).instalada, '2.8.1');
  assert.equal(rodar((c, p, o) => [ent('user', c, '2.8.0'), ent('project', c, '2.8.1', o)], { cwdPorLink: true }).instalada, '2.8.0');
});
test('recarga-registro-so-outro-repo: so project de outro repo => instalada nula', () => {
  assert.equal(rodar((c, p, o) => [ent('project', c, '2.8.1', o)]).instalada, null);
});
test('recarga-registro-fora-da-cache: entrada com installPath fora da pasta de cache carregada e ignorada', () => {
  assert.equal(rodar((c, p, o) => [ent('user', c, '2.8.1'), { scope: 'user', installPath: join(o, '9.9.9'), version: '9.9.9' }]).instalada, '2.8.1');
});

// ---- GM-36 T3 (REQ-MIU-1, #165): o processo na saída do script ----
test('reload-por-processo (o script real devolve o processo): o pai do node e o início dele, lido com LC_ALL=C e TZ=UTC; o início é o do pai, não o do node', () => {
  const r = rodar((c) => [ent('user', c, '2.8.1')]);
  assert.deepEqual(r.processo, ESTE_PROCESSO);
  assert.match(r.processo.inicio, /^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} \d\d:\d\d:\d\d \d{4}$/);
  assert.equal(r.chamadasDoPs.length, 1, 'um `ps` só');
  assert.match(r.chamadasDoPs[0], /^C UTC -o lstart= -p \d+$/, 'LC_ALL=C e TZ=UTC no ambiente do `ps`, só o início do pai');
  assert.equal(r.chamadasDoPs[0].endsWith(` ${process.pid}`), true);
});

test('reload-por-processo (outro fuso e outro idioma no ambiente dão a mesma chave): o texto do início não muda com TZ, LANG nem LC_ALL do ambiente', () => {
  const base = rodar((c) => [ent('user', c, '2.8.1')]);
  for (const env of [{ TZ: 'Asia/Tokyo', LC_ALL: 'pt_BR.UTF-8', LANG: 'pt_BR.UTF-8' }, { TZ: 'America/Sao_Paulo', LC_ALL: 'ja_JP.UTF-8', LC_TIME: 'de_DE.UTF-8' }, { TZ: 'Pacific/Kiritimati', LANG: 'fr_FR.UTF-8' }]) {
    const r = rodar((c) => [ent('user', c, '2.8.1')], { env });
    assert.deepEqual(r.processo, base.processo, JSON.stringify(env));
    assert.equal(r.chamadasDoPs[0].startsWith('C UTC '), true, 'o script fixa o idioma e o fuso, não herda');
  }
});

test('reload-por-processo (lido só quando as versões diferem): iguais, instalada ilegível ou ausente ⇒ nenhum `ps` e processo nulo', () => {
  const iguais = rodar((c) => [ent('user', c, '2.8.0')]);
  assert.equal(iguais.processo, null);
  assert.deepEqual(iguais.chamadasDoPs, [], 'versões iguais não rodam o ps');
  const ambiguo = rodar((c) => [ent('user', c, '2.8.1'), ent('user', c, '2.8.0')]);
  assert.equal(ambiguo.instalada, null);
  assert.equal(ambiguo.processo, null);
  assert.deepEqual(ambiguo.chamadasDoPs, []);
  const semRegistro = rodar(() => [], { semPlugin: true });
  assert.equal(semRegistro.processo, null);
  assert.deepEqual(semRegistro.chamadasDoPs, []);
  assert.equal(rodar((c) => [ent('user', c, '2.8.1')]).chamadasDoPs.length, 1, 'diferentes: 1 ps');
});

test('reload-marca-falha (processo ilegível): `ps` que falha, que não devolve nada ou devolve outra forma ⇒ processo nulo, as versões seguem na saída', () => {
  for (const [nome, ps] of [['sai com erro', 'exit 1'], ['saída vazia', 'exit 0'], ['texto que não é data', 'echo ontem'], ['data em outro idioma', 'echo "sáb dez 26 10:00:00 2026"'], ['lixo e data', 'echo "x"; echo "Sat Dec 26 10:00:00 2026"']]) {
    const r = rodar((c) => [ent('user', c, '2.8.1')], { ps });
    assert.equal(r.carregada, '2.8.0', nome);
    assert.equal(r.instalada, '2.8.1', nome);
    assert.equal(r.processo, null, nome);
  }
});

test('reload-por-processo (a data do ps é normalizada): espaços a mais viram um só', () => {
  const r = rodar((c) => [ent('user', c, '2.8.1')], { ps: 'echo "Mon Dec  7 09:05:03 2026"' });
  assert.deepEqual(r.processo, { ppid: process.pid, inicio: 'Mon Dec 7 09:05:03 2026' });
});

test('reload-marca-falha (ps travado): o script responde dentro do corte de 3000 ms do mod, com as versões e o processo nulo; o prazo de 1500 ms do ps é do script', () => {
  // `ps` que trava 30 s: o teste corta o script em 3000 ms (o `timeoutMs` de `lerVersoes`); sem o prazo do `ps` ele morre no corte (status nulo) e o mod fica sem resposta, sem aviso
  const r = rodar((c) => [ent('user', c, '2.8.1')], { ps: 'exec sleep 30', limiteMs: 3000 });
  assert.equal(r.carregada, '2.8.0');
  assert.equal(r.instalada, '2.8.1');
  assert.equal(r.processo, null);
  assert.ok(r.gastoMs >= 1400, `o prazo do ps é de 1500 ms, e o script esperou só ${r.gastoMs} ms`);
  assert.ok(r.gastoMs < 2800, `o script levou ${r.gastoMs} ms para responder`);
});

test('reload-por-processo (carregada ilegível): sem o plugin.json da raiz carregada o script não lê o processo nem roda o ps, e a carregada vai nula', () => {
  const r = rodar((c) => [ent('user', c, '2.8.1')], { semCarregada: true });
  assert.equal(r.carregada, null);
  assert.equal(r.instalada, '2.8.1');
  assert.equal(r.processo, null);
  assert.deepEqual(r.chamadasDoPs, []);
});

test('reload-por-processo (a data do ps, campo a campo): dia de 1 e 2 dígitos valem; dia de 3, nome com mais letras, hora ou ano fora do tamanho não', () => {
  const inicio = (ps) => rodar((c) => [ent('user', c, '2.8.1')], { ps: `echo "${ps}"` }).processo;
  assert.deepEqual(inicio('Sat Dec 6 10:00:00 2026'), { ppid: process.pid, inicio: 'Sat Dec 6 10:00:00 2026' });
  assert.deepEqual(inicio('Sat Dec 26 10:00:00 2026'), { ppid: process.pid, inicio: 'Sat Dec 26 10:00:00 2026' });
  for (const ruim of ['Sat Dec 126 10:00:00 2026', 'Satu Dec 26 10:00:00 2026', 'Sa Dec 26 10:00:00 2026', 'Sat Decc 26 10:00:00 2026', 'Sat De 26 10:00:00 2026', 'Sat Dec 26 1:00:00 2026', 'Sat Dec 26 10:00:00 202', 'Sat Dec 26 10:00:00 20266', 'sat Dec 26 10:00:00 2026', 'Sat Dec 26 10:00:00 2026 UTC']) {
    assert.equal(inicio(ruim), null, ruim);
  }
});
