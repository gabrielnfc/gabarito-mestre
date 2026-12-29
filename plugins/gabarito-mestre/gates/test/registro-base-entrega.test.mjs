// GM-37 T15 (REQ-PAR-1): em que checkout o `registro` grava e commita. CLI real, git real, repositório temporário com espaço no caminho.
// A = GM-1 (a entrega do checkout principal), B = GM-5 (a do comando). O plano e o diário de B ficam na raiz principal.
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'loop.mjs');
const REL = '.harness/entregas/GM-5/registro.md';
const PLANO = { entrega: 'GM-5', tasks: [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }] };
const RAMO_A = 'enabler/GM-1-a';
const RAMO_B = 'enabler/GM-5-b';
const SHA = 'a'.repeat(40);

/** `NODE_OPTIONS` que anota em `VISTO` a origem e o destino de cada `renameSync` cujo destino é um `registro.md`. */
const ANOTA_RENAME = `--import=data:text/javascript,${encodeURIComponent(`import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
const troca = fs.renameSync;
fs.renameSync = (de, para) => { if (String(para).endsWith('/registro.md')) fs.appendFileSync(process.env.VISTO, JSON.stringify([de, para])); return troca(de, para); };
syncBuiltinESMExports();`)}`;

const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });

const envLimpo = { ...process.env, CLAUDE_CODE_SESSION_ID: 'S1' };
for (const k of Object.keys(envLimpo)) if (/^GIT_/.test(k)) delete envLimpo[k];
delete envLimpo.CLAUDE_PROJECT_DIR;
const GIT = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
const g = (cwd, ...a) => execFileSync(GIT, ['-C', cwd, ...a], { encoding: 'utf8', env: envLimpo, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function semearDiario(dir, lista) {
  mkdirSync(dir, { recursive: true });
  lista.forEach(([tipo, dados], i) => {
    const r = diario.append(dir, 'loop', { ts: new Date(Date.UTC(2026, 0, 1, 0, 0, i + 1)).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados });
    assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
  });
}
const T1_INTEGRADA = [
  ['task.iniciada', { task: 'T1', papel: 'implementador', executor: 'orquestrador', motivo: 'task de uma linha' }],
  ['task.concluida', { task: 'T1', sha: SHA }], ['task.iniciada', { task: 'T1', papel: 'revisor' }],
  ['review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }], ['task.integrada', { task: 'T1', sha: SHA }],
];
const DESVIO = ['desvio', { task: 'T1', req: 'REQ-DIA-1', evidencia: 'o desvio de B', arquivos: ['src/t1.txt'], causa: 'tecnica' }];

/** Repositório em `principal` (branch criada a partir da main), com o plano e o diário de B só na raiz, sem commit. */
function cena({ principal = RAMO_A, ramoB = RAMO_B } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm37-t15-')));
  bases.push(base);
  const repo = join(base, 'meu repo');
  mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.email', 't@t'], ['user.name', 't'], ['commit.gpgsign', 'false']]) g(repo, 'config', k, v);
  writeFileSync(join(repo, 'README.md'), 'x\n');
  g(repo, 'add', '-A');
  g(repo, 'commit', '-q', '-m', 'chore: base');
  if (ramoB !== null) g(repo, 'branch', ramoB);
  if (principal !== 'main') g(repo, 'checkout', '-q', '-b', principal);
  const entregaB = join(repo, dirname(REL));
  semearDiario(entregaB, [...T1_INTEGRADA, DESVIO]);
  writeFileSync(join(entregaB, 'plano.json'), JSON.stringify(PLANO));
  return { base, repo, entregaB, naRaiz: join(repo, REL) };
}
const secundario = (c, nome, ...resto) => { const p = join(c.base, nome); g(c.repo, 'worktree', 'add', '-q', ...resto.slice(0, -1), p, resto.at(-1)); return p; };
/** Commita um `registro.md` qualquer na branch (por uma worktree temporária). */
function commitarEm(c, ramo) {
  const p = secundario(c, `tmp-${ramo.replace(/\W/g, '')}`, ramo);
  mkdirSync(join(p, dirname(REL)), { recursive: true });
  writeFileSync(join(p, REL), 'ANTIGO\n');
  g(p, 'add', '--', REL);
  g(p, 'commit', '-q', '-m', 'registro antigo');
  g(c.repo, 'worktree', 'remove', p);
}
function registro(c, { cwd = c.repo, env = {} } = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, 'registro', '--entrega', 'GM-5'], { cwd, encoding: 'utf8', env: { ...envLimpo, ...env } });
  let j = null;
  try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null: a asserção mostra a saída */ }
  return { rc: r.status, j, out: r.stdout + r.stderr };
}
/** Tudo o que não pode mudar num checkout: HEAD, branch, índice, árvore e status. */
const foto = (dir) => ({
  head: g(dir, 'rev-parse', 'HEAD'), branch: g(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), indice: g(dir, 'ls-files', '-s'),
  status: g(dir, 'status', '--porcelain', '--untracked-files=all'),
});
const refs = (c) => Object.fromEntries(g(c.repo, 'for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads').split('\n').map((l) => l.split(' ')));
const semRef = (o, k) => { const x = { ...o }; delete x[k]; return x; };
const umAviso = (r) => { assert.ok(Array.isArray(r.j?.aviso) && r.j.aviso.length === 1, `esperava 1 aviso: ${r.out}`); return r.j.aviso[0]; };
const recusa = (r, erro) => { assert.equal(r.rc, 1, r.out); assert.equal(r.j?.ok, false, r.out); assert.equal(r.j.erro, erro, r.out); return r.j.mensagem; };

/** O commit do registro entrou só em `ramo`, 1 vez, com só o arquivo, e os bytes são os do disco de `dir`. */
function commitouSoEm(c, antes, r, ramo, dir) {
  assert.equal(r.rc, 0, r.out);
  const depois = refs(c);
  assert.equal(r.j.commit, depois[ramo], r.out);
  assert.equal(g(c.repo, 'rev-list', '--count', `${antes[ramo]}..${ramo}`), '1');
  assert.equal(g(c.repo, 'diff-tree', '--no-commit-id', '--name-only', '-r', ramo), REL);
  assert.equal(g(c.repo, 'rev-parse', `${ramo}:${REL}`), g(dir, 'hash-object', join(dir, REL)));
  assert.deepEqual(semRef(depois, ramo), semRef(antes, ramo), 'nenhuma outra branch andou');
}

/** `git` de mentira na frente do real: falha quando os argumentos casam `FALHA` e já houve `PULA` casamentos; conta os casamentos em `CONTA`. */
function gitQueFalha(c, falha, pula = 0) {
  const bin = join(c.base, 'bin');
  mkdirSync(bin, { recursive: true });
  const conta = join(c.base, 'conta');
  writeFileSync(conta, '');
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in ${falha}) echo x >> "$CONTA"; if [ "$(wc -l < "$CONTA")" -gt "$PULA" ]; then echo "fatal: git de mentira" >&2; exit 128; fi;; esac\nexec "$GIT_REAL" "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  return { env: { PATH: `${bin}:${process.env.PATH}`, CONTA: conta, PULA: String(pula), GIT_REAL: GIT }, usos: () => readFileSync(conta, 'utf8').split('\n').filter(Boolean).length - pula };
}
/** origin/HEAD apontando para a main atual, com `harness.config.json` commitado nela (`null`: sem o arquivo). */
function comOrigin(c, config) {
  const p = secundario(c, 'origem', '--detach', 'main');
  if (config !== null) { writeFileSync(join(p, 'harness.config.json'), config); g(p, 'add', '-A'); g(p, 'commit', '-q', '-m', 'config'); }
  g(c.repo, 'update-ref', 'refs/remotes/origin/main', g(p, 'rev-parse', 'HEAD'));
  g(c.repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  g(c.repo, 'worktree', 'remove', '--force', p);
}

describe('registro: B em 1 checkout secundário, A no principal', () => {
  test('registro-de-b-commita-em-b: plano só na raiz (2b) ⇒ commit só na branch de B; HEAD, árvore e índice de A iguais', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    writeFileSync(join(c.repo, 'staged.txt'), 's\n');
    g(c.repo, 'add', 'staged.txt');
    writeFileSync(join(c.repo, 'README.md'), 'mudado em A\n');
    const [antes, a] = [refs(c), foto(c.repo)];
    const r = registro(c);
    commitouSoEm(c, antes, r, RAMO_B, b);
    assert.deepEqual(foto(c.repo), a, 'o checkout de A não mudou em nada');
    assert.equal(existsSync(c.naRaiz), false);
    assert.equal(r.j.arquivo, REL, 'relativo ao checkout do commit');
    assert.equal(r.j.checkout, b);
    assert.equal('aviso' in r.j, false, r.out);
    assert.equal(foto(b).status, '', 'o checkout de B fica limpo');
  });

  test('registro-de-b-commita-em-b: plano.json diferente nos dois (2c) ⇒ o mesmo', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    mkdirSync(join(b, dirname(REL)), { recursive: true });
    writeFileSync(join(b, dirname(REL), 'plano.json'), JSON.stringify({ ...PLANO, tasks: [{ id: 'T9', deps: [], arquivos: ['z'] }] }));
    g(b, 'add', '-A');
    g(b, 'commit', '-q', '-m', 'plano de B');
    const [antes, a] = [refs(c), foto(c.repo)];
    commitouSoEm(c, antes, registro(c), RAMO_B, b);
    assert.deepEqual(foto(c.repo), a);
  });

  test('registro-de-b-commita-em-b: rodado de dentro do secundário ⇒ o mesmo', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    const [antes, a] = [refs(c), foto(c.repo)];
    commitouSoEm(c, antes, registro(c, { cwd: b }), RAMO_B, b);
    assert.deepEqual(foto(c.repo), a);
  });

  test('registro-traz-os-eventos-de-b: o texto commitado traz a task integrada e o desvio do diário da raiz, mesmo com outro diário no secundário', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    semearDiario(join(b, dirname(REL)), [['descoberta', { evidencia: 'diário solto no secundário', causa: 'tecnica' }]]);
    assert.equal(registro(c).rc, 0);
    const t = g(b, 'show', `HEAD:${REL}`);
    const desvios = t.split('## Desvios\n')[1].split('\n## ')[0];
    assert.match(desvios, /T1 executada pelo orquestrador: task de uma linha/);
    assert.match(desvios, /task T1 · REQ-DIA-1 · tecnica · o desvio de B/);
    assert.doesNotMatch(desvios, /- nenhum/);
    assert.doesNotMatch(t, /diário solto no secundário/);
    assert.deepEqual(readdirSync(c.entregaB).sort(), ['events.loop.jsonl', 'plano.json'], 'o diário fica na raiz e nada mais aparece lá');
  });

  test('registro-cria-a-pasta-no-secundario: checkout sem .harness/entregas/GM-5 ⇒ grava e commita lá, sem temporário', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    assert.equal(existsSync(join(b, '.harness')), false, 'a pasta falta antes');
    const antes = refs(c);
    commitouSoEm(c, antes, registro(c), RAMO_B, b);
    assert.deepEqual(readdirSync(join(b, dirname(REL))), ['registro.md']);
  });

  test('registro-repete: gravado e não commitado no secundário (morte no meio) ⇒ a repetição commita lá; igual ao HEAD ⇒ commit nulo', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    mkdirSync(join(b, dirname(REL)), { recursive: true });
    writeFileSync(join(b, REL), 'pela metade');
    const antes = refs(c);
    commitouSoEm(c, antes, registro(c), RAMO_B, b);
    const depois = refs(c);
    const r2 = registro(c);
    assert.equal(r2.rc, 0, r2.out);
    assert.equal(r2.j.commit, null);
    assert.equal(r2.j.checkout, b);
    assert.deepEqual(refs(c), depois);
  });

  test('registro-repete: hook que recusa o commit ⇒ registro_nao_commitado, arquivo no secundário e A igual; sem o hook, a repetição commita lá', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    const hook = join(c.repo, '.git', 'hooks', 'pre-commit');
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(hook, '#!/bin/sh\necho "recusado pelo hook" >&2\nexit 1\n', { mode: 0o755 });
    const [antes, a] = [refs(c), foto(c.repo)];
    assert.match(recusa(registro(c), 'registro_nao_commitado'), /recusado pelo hook/);
    assert.equal(existsSync(join(b, REL)), true);
    assert.deepEqual([refs(c), foto(c.repo)], [antes, a]);
    rmSync(hook);
    commitouSoEm(c, antes, registro(c), RAMO_B, b);
  });

  test('registro-troca-por-rename: o registro antigo do secundário é trocado, não reescrito por cima, e não sobra .tmp', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    mkdirSync(join(b, dirname(REL)), { recursive: true });
    writeFileSync(join(b, REL), 'VELHO\n');
    linkSync(join(b, REL), join(c.base, 'outro nome'));
    const visto = join(c.base, 'trocas');
    assert.equal(registro(c, { env: { NODE_OPTIONS: ANOTA_RENAME, VISTO: visto } }).rc, 0);
    assert.equal(readFileSync(join(c.base, 'outro nome'), 'utf8'), 'VELHO\n', 'o arquivo antigo segue inteiro pelo outro nome');
    const [de, para] = JSON.parse(readFileSync(visto, 'utf8'));
    assert.equal(para, join(b, REL));
    assert.equal(dirname(de), dirname(para), 'o temporário nasce na pasta do destino, no secundário');
    assert.deepEqual(readdirSync(join(b, dirname(REL))), ['registro.md']);
  });
});

describe('registro: B sem checkout único, principal em branch que não é de outra entrega', () => {
  for (const ramo of ['main', 'next', 'wt/GM-5-T1']) {
    test(`registro-sem-checkout-igual: principal em ${ramo}, nenhum secundário ⇒ grava e commita na raiz, com aviso da branch`, () => {
      const c = cena({ principal: ramo });
      const antes = refs(c);
      const r = registro(c);
      commitouSoEm(c, antes, r, ramo, c.repo);
      assert.equal('checkout' in r.j, false, r.out);
      assert.ok(umAviso(r).includes(`commitado em ${ramo}, a branch do checkout principal`), r.out);
      assert.ok(umAviso(r).includes('nenhum checkout tem a branch da entrega GM-5'), r.out);
    });
  }

  test('registro-sem-checkout-igual: 2 secundários e o principal em main ⇒ o mesmo, com a lista', () => {
    const c = cena({ principal: 'main' });
    const b1 = secundario(c, 'wt b1', RAMO_B);
    const b2 = secundario(c, 'wt b2', '-b', 'fix/GM-5-c', 'main');
    const antes = refs(c);
    const r = registro(c);
    commitouSoEm(c, antes, r, 'main', c.repo);
    for (const x of ['commitado em main', b1, b2]) assert.ok(umAviso(r).includes(x), `${x}: ${r.out}`);
    assert.deepEqual([existsSync(join(b1, REL)), existsSync(join(b2, REL))], [false, false]);
  });

  test('registro-sem-checkout-igual: B só num secundário em HEAD solto ⇒ commita na main e o aviso o cita', () => {
    const c = cena({ principal: 'main' });
    const b = secundario(c, 'wt b', '--detach', RAMO_B);
    const antes = refs(c);
    const r = registro(c);
    commitouSoEm(c, antes, r, 'main', c.repo);
    assert.ok(umAviso(r).includes('HEAD solto') && umAviso(r).includes(b), r.out);
  });

  test('registro-no-principal-sem-aviso: o principal carrega B ⇒ commita nele, sem aviso nem checkout na resposta', () => {
    const c = cena({ principal: 'fix/GM-5-x' });
    secundario(c, 'wt b', RAMO_B);
    const antes = refs(c);
    const r = registro(c);
    commitouSoEm(c, antes, r, 'fix/GM-5-x', c.repo);
    assert.deepEqual(['aviso' in r.j, 'checkout' in r.j], [false, false], r.out);
  });
});

describe('registro: principal na branch de outra entrega ou em HEAD solto', () => {
  /** Recusa com o arquivo na raiz e nada mais mudado. Devolve a mensagem. */
  function naoCommita(c) {
    const [antes, a, r] = [refs(c), foto(c.repo), registro(c)];
    const m = recusa(r, 'registro_nao_commitado');
    assert.match(readFileSync(c.naRaiz, 'utf8'), /o desvio de B/, 'gravado na raiz');
    const f = foto(c.repo);
    assert.deepEqual(refs(c), antes);
    assert.deepEqual([f.head, f.branch, f.indice], [a.head, a.branch, a.indice]);
    assert.deepEqual(f.status.split('\n').filter((l) => !a.status.split('\n').includes(l)), [`?? ${REL}`], 'só o arquivo solto apareceu');
    return m;
  }
  const tem = (m, ...partes) => { for (const p of partes) assert.ok(m.includes(p), `faltou "${p}" em: ${m}`); };
  /** Segue a limpeza da mensagem: o arquivo solto sai e a raiz volta ao que era. */
  const limpar = (c, a) => { rmSync(c.naRaiz); assert.deepEqual(foto(c.repo), a); };

  test('registro-nao-commita-em-outra-entrega: principal na branch de A, B sem checkout ⇒ arquivo na raiz; seguida a mensagem, commita em B', () => {
    const c = cena();
    const a = foto(c.repo);
    g(c.repo, 'update-ref', `refs/remotes/origin/${RAMO_B}`, RAMO_B); // local e remota com o mesmo nome: a mensagem a cita 1 vez
    const m = naoCommita(c);
    tem(m, `está em ${RAMO_A}, a branch da GM-1`, `ponha a branch de GM-5 num checkout (git worktree add <pasta> ${RAMO_B}) e repita`,
      `depois de commitar em ${RAMO_B}, apague o ${REL} que ficou em ${c.repo} (só se o commit saiu em outro checkout)`, 'nenhum checkout tem a branch da entrega GM-5');
    assert.equal(m.includes('rebase parado, conclua-o'), false, m);
    assert.equal(naoCommita2(c), m, 'repetir sem mudar nada dá a mesma resposta');
    const b = secundario(c, 'wt b', RAMO_B);
    const antes = refs(c);
    commitouSoEm(c, antes, registro(c), RAMO_B, b);
    limpar(c, a);
  });
  function naoCommita2(c) {
    const antes = [refs(c), foto(c.repo)];
    const m = recusa(registro(c), 'registro_nao_commitado');
    assert.deepEqual([refs(c), foto(c.repo)], antes);
    return m;
  }

  test('registro-nao-commita-em-outra-entrega: a branch de B posta no próprio principal ⇒ a repetição commita nela', () => {
    const c = cena();
    naoCommita(c);
    g(c.repo, 'checkout', '-q', RAMO_B);
    const antes = refs(c);
    commitouSoEm(c, antes, registro(c), RAMO_B, c.repo);
  });

  test('registro-nao-commita-em-outra-entrega: B em 2 secundários ⇒ nenhum dos dois é escolhido; com um só, commita nele', () => {
    const c = cena();
    const a = foto(c.repo);
    const b1 = secundario(c, 'wt b1', RAMO_B);
    const b2 = secundario(c, 'wt b2', '-b', 'fix/GM-5-c', 'main');
    const fotos = [foto(b1), foto(b2)];
    const m = naoCommita(c);
    tem(m, `está em ${RAMO_A}, a branch da GM-1`, 'deixe a branch de GM-5 em um checkout só e repita', b1, b2, `apague o ${REL} que ficou em ${c.repo}`);
    assert.ok(m.includes(`${RAMO_B} ou fix/GM-5-c`) || m.includes(`fix/GM-5-c ou ${RAMO_B}`), m);
    assert.equal(m.includes('git worktree add'), false, m);
    assert.deepEqual([foto(b1), foto(b2)], fotos);
    g(c.repo, 'worktree', 'remove', b1);
    const antes = refs(c);
    commitouSoEm(c, antes, registro(c), 'fix/GM-5-c', b2);
    limpar(c, a);
  });

  test('registro-nao-commita-em-outra-entrega: principal em HEAD solto ⇒ não commita; seguida a mensagem, commita em B', () => {
    const c = cena();
    g(c.repo, 'checkout', '-q', '--detach');
    const a = foto(c.repo);
    tem(naoCommita(c), 'o checkout principal está em HEAD solto', 'se há um rebase parado, conclua-o', `git worktree add <pasta> ${RAMO_B}`);
    const b = secundario(c, 'wt b', RAMO_B);
    const antes = refs(c);
    commitouSoEm(c, antes, registro(c), RAMO_B, b);
    limpar(c, a);
  });

  test('registro-nao-commita-em-outra-entrega: principal na branch de uma TASK de A ⇒ também não commita', () => {
    const c = cena({ principal: 'wt/GM-1-T1' });
    tem(naoCommita(c), 'está em wt/GM-1-T1, a branch da GM-1');
  });

  test('registro-nao-commita-em-outra-entrega: registro.md commitado só numa branch wt/ de B, ou na main com a branch de B viva ⇒ grava na raiz', () => {
    for (const ramo of ['wt/GM-5-T1', 'main']) {
      const c = cena();
      if (ramo !== 'main') g(c.repo, 'branch', ramo);
      commitarEm(c, ramo);
      const m = naoCommita(c);
      assert.equal(m.includes('wt/GM-5'), false, m);
    }
  });

  test('registro-nao-commita-em-outra-entrega: B sem branch nenhuma ⇒ a saída é o principal fora de entrega, e segui-la commita', () => {
    const c = cena({ ramoB: null });
    const m = naoCommita(c);
    tem(m, 'não achei branch de GM-5: deixe o checkout principal numa branch que não seja de entrega e repita');
    assert.equal(/apague|git worktree add/.test(m), false, m);
    g(c.repo, 'checkout', '-q', 'main');
    const antes = refs(c);
    commitouSoEm(c, antes, registro(c), 'main', c.repo);
  });

  /** Recusa sem gravar: a raiz igual em bytes e status. Devolve a mensagem. */
  function nemGrava(c) {
    const antes = [refs(c), foto(c.repo), existsSync(c.naRaiz) ? readFileSync(c.naRaiz, 'utf8') : null];
    const m = recusa(registro(c), 'registro_nao_gravado');
    assert.deepEqual([refs(c), foto(c.repo), existsSync(c.naRaiz) ? readFileSync(c.naRaiz, 'utf8') : null], antes);
    return m;
  }

  test('registro-ja-commitado-em-b: commitado na branch de B ⇒ nem grava, nos 3 estados; seguida a mensagem no próprio principal, commita em B', () => {
    const estados = {
      'branch de A': () => {},
      'HEAD solto': (c) => g(c.repo, 'checkout', '-q', '--detach'),
      '2 secundários': (c) => { secundario(c, 'wt b1', RAMO_B); secundario(c, 'wt b2', '-b', 'fix/GM-5-c', 'main'); },
    };
    for (const [nome, montar] of Object.entries(estados)) {
      const c = cena();
      commitarEm(c, RAMO_B);
      montar(c);
      const m = nemGrava(c);
      tem(m, `o registro.md já está commitado (${RAMO_B})`, 'o texto se refaz do diário', 'e repita', nome === '2 secundários' ? 'está em 2 checkouts' : 'nenhum checkout tem a branch da entrega GM-5');
      assert.equal(m.includes('se há um rebase parado, conclua-o'), nome === 'HEAD solto', m);
      if (nome === '2 secundários') {
        tem(m, 'deixe a branch de GM-5 em um checkout só');
        g(c.repo, 'worktree', 'remove', join(c.base, 'wt b2'));
        const antes = refs(c);
        commitouSoEm(c, antes, registro(c), RAMO_B, join(c.base, 'wt b1'));
      } else {
        tem(m, `ponha a branch de GM-5 num checkout (git worktree add <pasta> ${RAMO_B})`);
        g(c.repo, 'checkout', '-q', RAMO_B); // o arquivo solto impediria esta troca
        const antes = refs(c);
        commitouSoEm(c, antes, registro(c), RAMO_B, c.repo);
      }
    }
  });

  test('registro-ja-commitado-em-b: rastreado no HEAD da raiz ⇒ nem grava por cima; seguida a mensagem, commita em B', () => {
    const c = cena();
    writeFileSync(c.naRaiz, 'RASTREADO\n');
    g(c.repo, 'add', '--', REL);
    g(c.repo, 'commit', '-q', '-m', 'veio da main');
    const a = foto(c.repo);
    tem(nemGrava(c), 'já está commitado (no HEAD do checkout principal)');
    assert.equal(readFileSync(c.naRaiz, 'utf8'), 'RASTREADO\n');
    const b = secundario(c, 'wt b', RAMO_B);
    const antes = refs(c);
    commitouSoEm(c, antes, registro(c), RAMO_B, b);
    assert.deepEqual(foto(c.repo), a);
  });

  test('registro-ja-commitado-em-b: a branch de B só no remoto, com o registro.md ⇒ nem grava, e a troca de branch funciona', () => {
    const c = cena();
    commitarEm(c, RAMO_B);
    g(c.repo, 'config', 'remote.origin.url', c.repo);
    g(c.repo, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
    g(c.repo, 'update-ref', `refs/remotes/origin/${RAMO_B}`, RAMO_B);
    g(c.repo, 'update-ref', 'refs/remotes/origin/wt/GM-5-T1', 'main');
    g(c.repo, 'branch', '-q', '-D', RAMO_B);
    const m = nemGrava(c);
    tem(m, `commitado (${RAMO_B})`, `(git worktree add -b ${RAMO_B} <pasta> origin/${RAMO_B})`);
    g(c.repo, 'checkout', '-q', RAMO_B);
    const antes = refs(c);
    commitouSoEm(c, antes, registro(c), RAMO_B, c.repo);
  });

  test('registro-ja-commitado-em-b: B mesclada na main e sem branch ⇒ nem grava, e a ida à main funciona', () => {
    const c = cena();
    commitarEm(c, RAMO_B);
    g(c.repo, 'update-ref', 'refs/heads/main', RAMO_B);
    g(c.repo, 'branch', '-q', '-D', RAMO_B);
    tem(nemGrava(c), 'já está commitado (main)', 'numa branch que não seja de entrega');
    g(c.repo, 'checkout', '-q', 'main');
    const antes = refs(c);
    commitouSoEm(c, antes, registro(c), 'main', c.repo);
  });
});

describe('registro: a saída da recusa funciona em cada estado que prende a branch de B', () => {
  const sh = (c, comando) => execFileSync('/bin/sh', ['-c', comando], { cwd: c.repo, encoding: 'utf8', env: { ...envLimpo, GIT_EDITOR: 'true' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const mensagem = (c, erro = 'registro_nao_commitado') => {
    const antes = refs(c);
    const m = recusa(registro(c), erro);
    assert.deepEqual(refs(c), antes, 'nada commitado');
    assert.equal(existsSync(c.naRaiz), erro === 'registro_nao_commitado', m);
    return m;
  };
  /** Roda, no checkout principal, um comando que a mensagem traz ao pé da letra; `<pasta…>` vira `pasta`. */
  function seguir(c, m, comando, pasta) {
    assert.ok(m.includes(comando), `faltou "${comando}" em: ${m}`);
    sh(c, comando.replace(/<pasta[^>]*>/, () => `'${pasta}'`));
  }
  /** Depois da saída, o registro commita em `ramo`, em `dir`. */
  const commita = (c, dir, ramo = RAMO_B) => { const antes = refs(c); commitouSoEm(c, antes, registro(c), ramo, dir); };
  /** 1 commit em A e 1 em B que mexem na mesma linha: o rebase de B sobre A para no conflito. */
  function conflito(c, b) {
    for (const [d, t] of [[c.repo, 'A\n'], [b, 'B\n']]) { writeFileSync(join(d, 'README.md'), t); g(d, 'commit', '-qam', t.trim()); }
  }
  const pararRebase = (dir, ...a) => assert.throws(() => g(dir, 'rebase', ...a), 'o rebase para no conflito');
  const resolver = (dir) => { writeFileSync(join(dir, 'README.md'), 'AB\n'); g(dir, 'add', 'README.md'); };
  const nova = (c) => join(c.base, 'pasta nova');
  const ADD = `git worktree add <pasta> ${RAMO_B}`;
  const addRecusado = (c) => assert.throws(() => sh(c, ADD.replace('<pasta>', () => `'${nova(c)}'`)), 'o git recusa o add neste estado');

  for (const motor of ['--merge', '--apply']) {
    test(`registro-saida-rebase-no-secundario: rebase ${motor} de B parado ⇒ concluir nesse caminho, sem worktree add; seguido, commita em B`, () => {
      const c = cena();
      const b = secundario(c, 'wt b', RAMO_B);
      conflito(c, b);
      pararRebase(b, motor, RAMO_A);
      addRecusado(c);
      const m = mensagem(c);
      assert.ok(m.includes(`conclua o rebase de ${RAMO_B} parado em ${b} (`), m);
      assert.equal(m.includes('git worktree add'), false, m);
      resolver(b);
      seguir(c, m, `git -C '${b}' rebase --continue`);
      commita(c, b);
    });
  }

  test('registro-saida-rebase-no-secundario: com o registro.md já commitado em B ⇒ nem grava, e a mesma saída leva ao commit', () => {
    const c = cena();
    commitarEm(c, RAMO_B);
    const b = secundario(c, 'wt b', RAMO_B);
    conflito(c, b);
    pararRebase(b, RAMO_A);
    const m = mensagem(c, 'registro_nao_gravado');
    resolver(b);
    seguir(c, m, `git -C '${b}' rebase --continue`);
    commita(c, b);
  });

  test('registro-saida-bisect-no-secundario: bisect de B ⇒ terminar nesse caminho; seguido, commita em B', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    for (const n of ['1', '2', '3']) { writeFileSync(join(b, 'README.md'), n); g(b, 'commit', '-qam', n); }
    g(b, 'bisect', 'start', 'HEAD', 'HEAD~3');
    addRecusado(c);
    const m = mensagem(c);
    assert.equal(recusa(registro(c, { cwd: b }), 'registro_nao_commitado'), m, 'de dentro do secundário, a mesma saída');
    assert.ok(m.includes(`termine o bisect de ${RAMO_B} em ${b} (`), m);
    assert.equal(m.includes('git worktree add'), false, m);
    seguir(c, m, `git -C '${b}' bisect reset`);
    commita(c, b);
  });

  test('registro-saida-pasta-apagada: secundário de B apagado à mão ⇒ cita a pasta e manda o prune antes do add; seguido, commita em B', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    rmSync(b, { recursive: true });
    addRecusado(c);
    const m = mensagem(c);
    assert.ok(m.includes(`a pasta ${b}, que prende ${RAMO_B}, foi apagada ou movida à mão`), m);
    assert.equal(m.includes('unlock'), false, m);
    seguir(c, m, `git worktree prune && ${ADD}`, nova(c));
    commita(c, nova(c));
  });

  test('registro-saida-pasta-apagada: apagada com o rebase de B parado ⇒ o prune, não o rebase numa pasta que não há', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    conflito(c, b);
    pararRebase(b, RAMO_A);
    rmSync(b, { recursive: true });
    const m = mensagem(c);
    assert.equal(m.includes('rebase --continue'), false, m);
    seguir(c, m, `git worktree prune && ${ADD}`, nova(c));
    commita(c, nova(c));
  });

  test('registro-saida-pasta-apagada: travada (git worktree lock) ⇒ destrava antes do prune, que sozinho não a solta', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    g(c.repo, 'worktree', 'lock', b);
    rmSync(b, { recursive: true });
    g(c.repo, 'worktree', 'prune');
    addRecusado(c);
    const m = mensagem(c);
    seguir(c, m, `git worktree unlock '${b}' && git worktree prune && ${ADD}`, nova(c));
    commita(c, nova(c));
  });

  test('registro-saida-pasta-movida: secundário de B movido à mão ⇒ repair na pasta nova; seguido, commita nela', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    renameSync(b, nova(c));
    const m = mensagem(c);
    seguir(c, m, 'git worktree repair <pasta nova>', nova(c));
    commita(c, nova(c));
  });

  test('registro-saida-no-principal: rebase ou bisect de B parado no próprio principal ⇒ terminar nele; seguido, commita nele', () => {
    const r = cena();
    writeFileSync(join(r.repo, 'README.md'), 'A\n');
    g(r.repo, 'commit', '-qam', 'A');
    g(r.repo, 'checkout', '-q', RAMO_B);
    writeFileSync(join(r.repo, 'README.md'), 'B\n');
    g(r.repo, 'commit', '-qam', 'B');
    pararRebase(r.repo, RAMO_A);
    const m = mensagem(r);
    resolver(r.repo);
    seguir(r, m, `git -C '${r.repo}' rebase --continue`);
    commita(r, r.repo);

    const c = cena();
    g(c.repo, 'checkout', '-q', RAMO_B);
    for (const n of ['1', '2', '3']) { writeFileSync(join(c.repo, 'README.md'), n); g(c.repo, 'commit', '-qam', n); }
    g(c.repo, 'bisect', 'start', 'HEAD', 'HEAD~3');
    seguir(c, mensagem(c), `git -C '${c.repo}' bisect reset`);
    commita(c, c.repo);
  });

  test('registro-saida-add-direto: rebase de A parado no principal, ou B em HEAD solto num secundário ⇒ a branch de B está livre e o add serve', () => {
    const r = cena();
    g(r.repo, 'checkout', '-q', RAMO_B);
    writeFileSync(join(r.repo, 'README.md'), 'B\n');
    g(r.repo, 'commit', '-qam', 'B');
    g(r.repo, 'checkout', '-q', RAMO_A);
    writeFileSync(join(r.repo, 'README.md'), 'A\n');
    g(r.repo, 'commit', '-qam', 'A');
    pararRebase(r.repo, RAMO_B);
    const s = cena();
    secundario(s, 'wt b', '--detach', RAMO_B);
    for (const c of [r, s]) {
      const m = mensagem(c);
      assert.equal(/rebase --continue|bisect reset|worktree prune/.test(m), false, m);
      seguir(c, m, ADD, nova(c));
      commita(c, nova(c));
    }
  });

  test('registro-saida-add-direto: pasta apagada, rebase e bisect de OUTRAS branches, e arquivo solto entre os registros do git ⇒ não prendem B', () => {
    const c = cena();
    const x = secundario(c, 'wt x', '-b', 'feat/x', 'main');
    rmSync(x, { recursive: true });
    const y = secundario(c, 'wt y', '-b', 'feat/y', 'main');
    conflito(c, y);
    pararRebase(y, RAMO_A);
    const z = secundario(c, 'wt z', '-b', 'feat/z', 'main');
    for (const n of ['1', '2', '3']) { writeFileSync(join(z, 'README.md'), n); g(z, 'commit', '-qam', n); }
    g(z, 'bisect', 'start', 'HEAD', 'HEAD~3');
    writeFileSync(join(c.repo, '.git', 'worktrees', '.DS_Store'), 'x');
    const m = mensagem(c);
    assert.equal(/rebase --continue|bisect reset|worktree prune/.test(m), false, m);
    seguir(c, m, ADD, nova(c));
    commita(c, nova(c));
  });

  test('registro-saida-caminho-dificil: aspa no caminho e ponteiro relativo no registro do git ⇒ o comando roda como está', () => {
    const c = cena();
    const b = secundario(c, "wt d'b", RAMO_B);
    g(c.repo, 'worktree', 'lock', b);
    rmSync(b, { recursive: true });
    seguir(c, mensagem(c), `git worktree unlock '${b.replace("'", "'\\''")}' && git worktree prune && ${ADD}`, nova(c));
    commita(c, nova(c));

    const r = cena();
    const s = secundario(r, 'wt b', RAMO_B);
    conflito(r, s);
    const registroGit = g(s, 'rev-parse', '--absolute-git-dir');
    pararRebase(s, RAMO_A);
    writeFileSync(join(registroGit, 'gitdir'), `${relative(registroGit, join(s, '.git'))}\n`);
    const m = mensagem(r);
    resolver(s);
    seguir(r, m, `git -C '${s}' rebase --continue`);
    g(r.repo, 'worktree', 'repair', s); // git antigo não lê ponteiro relativo na lista
    commita(r, s);
  });

  test('registro-saida-registro-ilegivel: registro do git que existe e não se lê ⇒ registro_nao_gravado, nunca "branch livre"', () => {
    const c = cena();
    const x = secundario(c, 'wt x', '-b', 'feat/x', 'main');
    mkdirSync(join(g(x, 'rev-parse', '--absolute-git-dir'), 'BISECT_START'));
    assert.match(mensagem(c, 'registro_nao_gravado'), /EISDIR.*repita$/);
  });

  test('registro-saida-duas-branches:B em 2 branches, 1 livre e 1 presa ⇒ 1 saída para cada, e cada uma leva ao commit', () => {
    for (const qual of ['livre', 'presa']) {
      const c = cena();
      const b = secundario(c, 'wt b', '-b', 'fix/GM-5-c', RAMO_B);
      conflito(c, b);
      pararRebase(b, RAMO_A);
      const m = mensagem(c);
      if (qual === 'livre') { seguir(c, m, ADD, nova(c)); commita(c, nova(c)); continue; }
      resolver(b);
      seguir(c, m, `git -C '${b}' rebase --continue`);
      commita(c, b, 'fix/GM-5-c');
    }
  });

  test('registro-saida-so-no-remoto: a branch de B em 2 remotos e nenhuma local ⇒ 1 comando por remoto, e cada um leva ao commit', () => {
    for (const remoto of ['origin', 'outro']) {
      const c = cena();
      for (const x of ['origin', 'outro']) {
        g(c.repo, 'config', `remote.${x}.url`, c.repo);
        g(c.repo, 'config', `remote.${x}.fetch`, `+refs/heads/*:refs/remotes/${x}/*`);
        g(c.repo, 'update-ref', `refs/remotes/${x}/${RAMO_B}`, RAMO_B);
      }
      g(c.repo, 'branch', '-q', '-D', RAMO_B);
      addRecusado(c);
      const m = mensagem(c);
      seguir(c, m, `git worktree add -b ${RAMO_B} <pasta> ${remoto}/${RAMO_B}`, nova(c));
      const antes = { ...refs(c) };
      commitouSoEm(c, antes, registro(c), RAMO_B, nova(c));
    }
  });

  test('registro-saida-remoto-com-barra: remoto `time/x` ⇒ a branch nasce com o nome certo e o registro commita nela', () => {
    const c = cena();
    g(c.repo, 'config', 'remote.time/x.url', c.repo);
    g(c.repo, 'config', 'remote.time/x.fetch', '+refs/heads/*:refs/remotes/time/x/*');
    g(c.repo, 'update-ref', `refs/remotes/time/x/${RAMO_B}`, RAMO_B);
    g(c.repo, 'branch', '-q', '-D', RAMO_B);
    seguir(c, mensagem(c), `git worktree add -b ${RAMO_B} <pasta> time/x/${RAMO_B}`, nova(c));
    commita(c, nova(c));
  });

  test('registro-saida-local-e-remota: 1 branch de B local e outra, de nome diferente, só no remoto ⇒ 1 comando para cada, da ref dela', () => {
    const FIX = 'fix/GM-5-c';
    for (const qual of [RAMO_B, FIX]) {
      const c = cena();
      g(c.repo, 'config', 'remote.ori.url', c.repo); // começo do nome do outro remoto
      g(c.repo, 'config', 'remote.origin.url', c.repo);
      g(c.repo, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*');
      g(c.repo, 'update-ref', `refs/remotes/origin/${FIX}`, 'main');
      const m = mensagem(c);
      assert.ok(m.includes(`(${ADD}); ou ponha a branch de GM-5 num checkout (git worktree add -b ${FIX} <pasta> origin/${FIX}) e repita`), m);
      seguir(c, m, qual === FIX ? `git worktree add -b ${FIX} <pasta> origin/${FIX}` : ADD, nova(c));
      commita(c, nova(c), qual);
    }
  });

  describe('registro-prova-o-checkout', () => {
    const DENTRO = 'meu repo/.harness/worktrees/wt b';
    /** Recusa sem gravar nem commitar: refs, e HEAD, índice, árvore e status de cada um de `dirs`, iguais. Devolve a mensagem. */
    function semProva(c, causa, { dirs = [c.repo], env } = {}) {
      const antes = [refs(c), dirs.map(foto)];
      const m = recusa(registro(c, { env }), 'registro_nao_gravado');
      assert.ok(m.includes(causa), `faltou "${causa}" em: ${m}`);
      assert.deepEqual([refs(c), dirs.map(foto)], antes);
      return m;
    }

    for (const principal of [RAMO_A, 'main']) {
      test(`registro-prova-o-checkout: secundário de B travado e sem .git, dentro do repo, principal em ${principal} ⇒ nada em A; seguida a saída, commita em B`, () => {
        const c = cena({ principal });
        const b = secundario(c, DENTRO, RAMO_B);
        g(c.repo, 'worktree', 'lock', b);
        rmSync(join(b, '.git'));
        const m = semProva(c, `a pasta ${b} está sem o .git dela; nada foi gravado nem commitado; rode git worktree repair e repita`);
        seguir(c, m, 'git worktree repair');
        commita(c, b);
      });

      test(`registro-prova-o-checkout: a pasta de B recriada vazia, principal em ${principal} ⇒ nada em A; seguida a saída, commita em B`, () => {
        const c = cena({ principal });
        const b = secundario(c, DENTRO, RAMO_B);
        g(c.repo, 'worktree', 'lock', b);
        rmSync(b, { recursive: true });
        mkdirSync(b);
        const m = semProva(c, `a pasta ${b} está sem o .git dela`);
        assert.deepEqual(readdirSync(b), []);
        seguir(c, m, `git worktree unlock '${b}' && git worktree prune && ${ADD}`, nova(c));
        commita(c, nova(c));
      });
    }

    test('registro-prova-o-checkout: sem .git e fora do repo ⇒ a mesma causa e a mesma saída', () => {
      const c = cena();
      const b = secundario(c, 'wt b', RAMO_B);
      g(c.repo, 'worktree', 'lock', b);
      rmSync(join(b, '.git'));
      seguir(c, semProva(c, `a pasta ${b} está sem o .git dela`), 'git worktree repair');
      commita(c, b);
    });

    /** Roda as pastas à mão: a de `dirs[i]` passa a ter o que estava em `dirs[i + 1]`. */
    function rodar(c, dirs) {
      const t = join(c.base, 'de passagem');
      renameSync(dirs[0], t);
      dirs.slice(1).forEach((d, i) => renameSync(d, dirs[i]));
      renameSync(t, dirs.at(-1));
    }

    test('registro-prova-o-checkout: pastas de A e de B trocadas à mão ⇒ nada em A; seguida a saída, commita em B, com 2 ou 3 pastas na troca', () => {
      for (const tres of [false, true]) {
        const c = cena({ principal: 'main', ramoB: RAMO_B });
        const b = secundario(c, 'wt b', RAMO_B);
        const a = secundario(c, 'wt a', '-b', RAMO_A, 'main');
        const todas = tres ? [b, a, secundario(c, 'wt x', '-b', 'feat/x', 'main')] : [b, a];
        rodar(c, todas);
        const m = semProva(c, `o checkout ${b} está em ${RAMO_A}, não numa branch da GM-5`, { dirs: [c.repo, ...todas] });
        seguir(c, m, `git worktree repair ${todas.map((d) => `'${d}'`).join(' ')}`);
        commita(c, todas.at(-1)); // onde a pasta de B está
        assert.equal(foto(b).status, '', 'a pasta de A segue limpa');
      }
    });

    test('registro-prova-o-checkout: a pasta de A posta no lugar da de B, que sumiu ⇒ devolver a de A; seguidas as 2 saídas, commita em B', () => {
      const c = cena({ principal: 'next' });
      const b = secundario(c, 'wt b', RAMO_B);
      const a = secundario(c, 'wt a', '-b', RAMO_A, 'main');
      renameSync(b, nova(c));
      renameSync(a, b);
      seguir(c, semProva(c, `está em ${RAMO_A}, não numa branch da GM-5`, { dirs: [c.repo, b] }), `mv '${b}' '${a}'`);
      assert.equal(foto(a).branch, RAMO_A);
      g(c.repo, 'worktree', 'repair', nova(c));
      commita(c, nova(c));
    });

    {
      const casos = {
        'outro repositório': [`está em main, não numa branch da GM-5`, (c, b) => { rmSync(b, { recursive: true }); mkdirSync(b); g(b, 'init', '-q', '-b', 'main'); }],
        'cópia de A': [`está em ${RAMO_A}, não numa branch da GM-5`, (c, b) => writeFileSync(join(b, '.git'), readFileSync(join(secundario(c, 'wt a', '-b', RAMO_A, 'main'), '.git')))],
        '.git pasta vazia': ['responde por outra pasta', (c, b) => { rmSync(join(b, '.git')); mkdirSync(join(b, '.git')); }],
      };
      for (const [nome, [causa, montar]] of Object.entries(casos)) test(`registro-prova-o-checkout: ${nome} no lugar da pasta de B ⇒ tirar do lugar; seguido, commita em B`, () => {
        const c = cena({ principal: 'main' });
        const b = secundario(c, DENTRO, RAMO_B);
        montar(c, b);
        const m = semProva(c, causa);
        assert.ok(m.includes(`o que está em ${b} não é a worktree de ${RAMO_B}: tire essa pasta do lugar, rode git worktree prune`), `${nome}: ${m}`);
        renameSync(b, join(c.base, 'tirada'));
        seguir(c, m, `git worktree prune && ${ADD}`, nova(c));
        commita(c, nova(c));
      });
    }

    for (const [nome, texto] of [['vazio', ''], ['com texto estranho', 'lixo\n'], ['que aponta para o que não há', 'gitdir: /nao/ha\n']]) {
      test(`registro-prova-o-checkout: .git de B ${nome} ⇒ repair; seguido, commita em B`, () => {
        const c = cena();
        const b = secundario(c, 'wt b', RAMO_B);
        writeFileSync(join(b, '.git'), texto);
        seguir(c, semProva(c, `a prova do checkout ${b} falhou: fatal: `), 'git worktree repair');
        commita(c, b);
      });
    }

    test('registro-prova-o-checkout: .git de B que não se lê ⇒ git sem resposta, nunca checkout ausente', { skip: process.getuid?.() === 0 }, () => {
      const c = cena();
      const b = secundario(c, 'wt b', RAMO_B);
      chmodSync(join(b, '.git'), 0o000);
      const m = semProva(c, 'o git não respondeu (a prova do checkout');
      assert.match(m, /EACCES.*repita$/);
      chmodSync(join(b, '.git'), 0o644);
      commita(c, b);
    });

    /** `git` que, na 1ª `worktree list`, responde e só então roda `git -C <dir> <args>`: a branch muda depois da leitura. */
    function trocaDepoisDaLista(c, dir, ...args) {
      const bin = join(c.base, 'bin-troca');
      mkdirSync(bin);
      writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" worktree list "*) if [ ! -e "$FEITO" ]; then "$GIT_REAL" "$@"; : > "$FEITO"; exec "$GIT_REAL" -C "$ONDE" ${args.join(' ')} >/dev/null 2>&1; fi;; esac\nexec "$GIT_REAL" "$@"\n`);
      chmodSync(join(bin, 'git'), 0o755);
      return { PATH: `${bin}:${process.env.PATH}`, FEITO: join(c.base, 'feito'), GIT_REAL: GIT, ONDE: dir };
    }
    const HEAD_SOLTO = 'HEAD solto';
    for (const [de, para] of [['main', RAMO_A], ['fix/GM-5-x', RAMO_A], ['fix/GM-5-x', HEAD_SOLTO], ['main', HEAD_SOLTO], [RAMO_A, 'main'], [HEAD_SOLTO, 'main']]) {
      test(`registro-prova-o-checkout: principal trocado de ${de} para ${para} depois da leitura da lista ⇒ nada gravado; a repetição decide de novo`, () => {
        const c = cena({ principal: de === HEAD_SOLTO ? 'next' : de });
        if (de === HEAD_SOLTO) g(c.repo, 'checkout', '-q', '--detach');
        if (para === RAMO_A) g(c.repo, 'branch', RAMO_A, 'main');
        const antes = refs(c);
        const env = trocaDepoisDaLista(c, c.repo, 'checkout', '-q', ...(para === HEAD_SOLTO ? ['--detach'] : [para]));
        const m = recusa(registro(c, { env }), 'registro_nao_gravado');
        assert.ok(existsSync(env.FEITO), 'a troca aconteceu');
        assert.ok(m.includes(`está em ${para}, ${de === 'fix/GM-5-x' ? 'não numa branch da GM-5' : `não mais em ${de}`}; nada foi gravado nem commitado; repita`), m);
        assert.deepEqual([refs(c), existsSync(c.naRaiz), g(c.repo, 'diff', '--cached', '--name-only')], [antes, false, '']);
        if (para === 'main') { commita(c, c.repo, 'main'); return; }
        if (de === 'fix/GM-5-x') g(c.repo, 'branch', '-q', '-D', de);
        seguir(c, mensagem(c), ADD, nova(c));
        commita(c, nova(c));
      });
    }

    test('registro-prova-o-checkout: secundário trocado de branch depois da leitura da lista ⇒ nada gravado; de volta a B, commita', () => {
      const c = cena({ principal: 'main' });
      const b = secundario(c, 'wt b', RAMO_B);
      g(c.repo, 'branch', RAMO_A, 'main');
      const m = recusa(registro(c, { env: trocaDepoisDaLista(c, b, 'checkout', '-q', RAMO_A) }), 'registro_nao_gravado');
      assert.match(m, /está em enabler\/GM-1-a, não numa branch da GM-5; nada foi gravado nem commitado; repita$/);
      assert.equal(existsSync(join(b, '.harness')), false);
      g(b, 'checkout', '-q', RAMO_B);
      commita(c, b);
    });

    test('registro-prova-o-checkout: a prova usa o idPadrao já lido do principal, sem ler o config de novo', () => {
      const c = cena();
      const b = secundario(c, 'wt b', RAMO_B);
      comOrigin(c, '{}');
      const s = gitQueFalha(c, '*" for-each-ref --format=%(refname) %(objectname) "*', 1);
      const antes = refs(c);
      commitouSoEm(c, antes, registro(c, { env: s.env }), RAMO_B, b);
      assert.equal(s.usos(), 0, 'o config foi lido 1 vez só');
    });

    for (const principal of ['main', RAMO_A]) {
      for (const pergunta of ['" rev-parse --show-toplevel "', '" symbolic-ref -q HEAD "']) {
        test(`registro-prova-o-checkout: git que falha durante a prova em${pergunta.replaceAll('"', '')}com o principal em ${principal} ⇒ a regra do git sem resposta`, () => {
          const c = cena({ principal });
          const dirs = [c.repo, ...(principal === 'main' ? [] : [secundario(c, 'wt b', RAMO_B)])];
          const s = gitQueFalha(c, pergunta);
          const m = semProva(c, 'o git não respondeu (a prova do checkout', { dirs, env: s.env });
          assert.equal(s.usos(), 1, 'a falha injetada caiu na prova');
          assert.match(m, /fatal: git de mentira\).*repita$/);
          commita(c, dirs.at(-1), principal === 'main' ? 'main' : RAMO_B);
        });
      }
    }
  });
});

describe('registro: git sem resposta', () => {
  /** Nada gravado nem commitado em checkout nenhum, com a causa e "repita"; sem a falha, a repetição dá certo. */
  function semResposta(c, falha, causa, { pula = 0, dirs = [c.repo] } = {}) {
    const antes = [refs(c), dirs.map(foto)];
    const s = gitQueFalha(c, falha, pula);
    const m = recusa(registro(c, { env: s.env }), 'registro_nao_gravado');
    assert.ok(s.usos() > 0, 'a falha injetada foi usada');
    assert.ok(m.includes(causa) && /repita$/.test(m), m);
    assert.equal(m.includes('leio da raiz'), false, m);
    assert.deepEqual([refs(c), dirs.map(foto)], antes);
  }

  test('registro-git-sem-resposta: git worktree list que falha ⇒ registro_nao_gravado com a causa, nada em checkout nenhum; a repetição commita', () => {
    for (const principal of [RAMO_A, 'main']) {
      const c = cena({ principal });
      const b = secundario(c, 'wt b', RAMO_B);
      semResposta(c, '*" worktree list "*', 'git worktree list falhou', { dirs: [c.repo, b] });
      const antes = refs(c);
      commitouSoEm(c, antes, registro(c), RAMO_B, b);
    }
  });

  test('registro-git-sem-resposta: config de origin/HEAD que não se lê ⇒ o mesmo', () => {
    const c = cena();
    const b = secundario(c, 'wt b', RAMO_B);
    comOrigin(c, '{}');
    semResposta(c, '*":harness.config.json "*|*" ls-tree -z "*', 'git não leu harness.config.json de origin/HEAD', { dirs: [c.repo, b] });
  });

  test('registro-git-sem-resposta: a config que só falha na 2ª leitura, a que decide o commit na raiz ⇒ não commita na branch de A', () => {
    // idPadrao próprio: com o padrão de fábrica, `feat/e1` passaria por branch de nenhuma entrega
    const c = cena({ principal: 'feat/e1', ramoB: null });
    comOrigin(c, JSON.stringify({ fluxo: { idPadrao: '^(e\\d+|GM-\\d+)$' } }));
    semResposta(c, '*":harness.config.json "*|*" ls-tree -z "*', 'git não leu harness.config.json de origin/HEAD', { pula: 1 });
    const refsFalham = '*" for-each-ref --format=%(refname) %(objectname) "*';
    semResposta(c, refsFalham, 'git não leu refs/remotes/origin/HEAD', { pula: 1 });
    assert.match(recusa(registro(c), 'registro_nao_commitado'), /está em feat\/e1, a branch da e1/);
  });

  test('registro-git-sem-resposta: a pergunta "já commitado?" que falha não conta como não commitado', () => {
    const c = cena();
    semResposta(c, '*" ls-tree --full-tree "*', 'git de mentira');
    semResposta(c, '*" for-each-ref --format=%(refname) refs/heads "*', 'git de mentira');
    semResposta(c, '*" rev-parse --git-common-dir "*', 'git de mentira');
    semResposta(c, '*" remote "', 'git de mentira');
  });
});

test('registro-id-padrao: config ausente, inválida, vazia ou longa vale o padrão de fábrica, e a branch de A segue reconhecida', () => {
  const longo = `^(${'x'.repeat(200)}|e\\d+)$`;
  for (const idPadrao of ['^(GM-\\d+)$', '', '(', longo, 42, undefined]) {
    const c = cena();
    comOrigin(c, JSON.stringify({ fluxo: { idPadrao } }));
    assert.match(recusa(registro(c), 'registro_nao_commitado'), /a branch da GM-1/, String(idPadrao));
  }
  const semArquivo = cena();
  comOrigin(semArquivo, null);
  assert.match(recusa(registro(semArquivo), 'registro_nao_commitado'), /a branch da GM-1/);
});
