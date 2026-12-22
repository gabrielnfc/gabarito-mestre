// GM-27 T5 (REQ-SEG-2, #83): `loop.mjs refs preparar`, o aviso do `abrir` e a ligação dos 6 comandos novos ao despacho do CLI.
// Repositórios SÓ temporários, com remoto LOCAL (pasta bare): nenhum teste mexe nas refs do repositório real nem acessa a rede.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { lerConfigOrigin } from '../lib/config.mjs';
import { ESPEC_DO_CLI, Falha } from '../scripts/loop.mjs';
import * as mutacoes from '../scripts/loop-mutacoes.mjs';
import * as recurso from '../scripts/loop-recurso.mjs';
import { MOTIVO_SEM_ORIGIN_HEAD, ramoPadraoDe, ramoValido, refs } from '../scripts/loop-refs.mjs';
import { SCRIPT, ambiente, bytesDoDiario, g, novoTmp, semEfeito } from './_loop-cli-helpers.mjs';

const ORIGIN_HEAD = 'refs/remotes/origin/HEAD';
// GM-27 T33: `assumir` saiu da lista dos módulos vazios (o corpo dele é provado pelo comando real em loop-dono.test.mjs); a forma e o texto de uso dele seguem conferidos abaixo, com asserção própria
const COMANDOS_NOVOS = ['refs', 'mutar', 'mutacoes', 'recurso', 'esperar'];

/** `git init`, identidade e um commit. */
function repo(dir, ramo = 'main') {
  mkdirSync(dir, { recursive: true });
  g(dir, 'init', '-q', '-b', ramo);
  g(dir, 'config', 'user.email', 't@t');
  g(dir, 'config', 'user.name', 't');
  g(dir, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'a.txt'), `${ramo}\n`);
  g(dir, 'add', '-A');
  g(dir, 'commit', '-q', '-m', `chore: ${ramo}`);
}

/** Remoto LOCAL (bare) com `main` (padrão) e `dev`; devolve o caminho dele e os shas das duas pontas. */
function remotoLocal() {
  const base = novoTmp('refs-remoto-');
  const semente = join(base, 'semente');
  repo(semente);
  g(semente, 'checkout', '-q', '-b', 'dev');
  writeFileSync(join(semente, 'dev.txt'), 'dev\n');
  g(semente, 'add', '-A');
  g(semente, 'commit', '-q', '-m', 'feat: dev');
  g(semente, 'checkout', '-q', 'main');
  const bare = join(base, 'remoto.git');
  g(base, 'init', '-q', '--bare', '-b', 'main', bare);
  g(semente, 'push', '-q', bare, 'main', 'dev');
  return { bare, main: g(semente, 'rev-parse', 'main').trim(), dev: g(semente, 'rev-parse', 'dev').trim(), semente };
}

/** Um ambiente do CLI (entrega GM-10) com o remoto local como `origin` e NENHUMA ref de origem buscada. */
function ambienteComRemoto() {
  const r = remotoLocal();
  const amb = ambiente();
  g(amb.dir, 'remote', 'add', 'origin', r.bare);
  return { ...r, amb };
}

const refsDe = (dir) => g(dir, 'for-each-ref', '--format=%(refname) %(objectname) %(symref)', 'refs/remotes').trim();
const preparar = (amb, extra = {}) => amb.cli(['refs', 'preparar'], { extra });

describe('refs preparar', () => {
  test('refs-cria-o-que-falta: sem a ref, busca a branch padrão e liga origin/HEAD; a 2ª vez não muda nada', () => {
    const { amb, main } = ambienteComRemoto();
    assert.equal(refsDe(amb.dir), '', 'ponto de partida: nenhuma ref de origem');
    const r = preparar(amb);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.ok, true);
    assert.deepEqual(r.j.criadas, ['refs/remotes/origin/main', ORIGIN_HEAD]);
    assert.equal(r.j.branch_padrao, 'main');
    assert.equal(r.j.ja_existia, false);
    assert.equal(g(amb.dir, 'symbolic-ref', ORIGIN_HEAD).trim(), 'refs/remotes/origin/main');
    assert.equal(g(amb.dir, 'rev-parse', 'refs/remotes/origin/main').trim(), main, 'a ponta é a do remoto');
    // a ref que o `abrir` lê passa a existir
    assert.equal(lerConfigOrigin(amb.dir).motivo === MOTIVO_SEM_ORIGIN_HEAD, false);
    const depois = refsDe(amb.dir);
    const de2 = preparar(amb);
    assert.equal(de2.rc, 0, de2.out + de2.err);
    assert.deepEqual(de2.j.criadas, []);
    assert.equal(de2.j.ja_existia, true);
    assert.equal(Object.hasOwn(de2.j, 'diferenca'), false, 'igual ao remoto: sem diferença');
    assert.equal(refsDe(amb.dir), depois, 'a 2ª vez não mudou nenhuma ref');
  });

  test('refs-cria-o-que-falta: com a branch já buscada, só liga o symref (não busca de novo nem move a ponta)', () => {
    const { amb, main, semente } = ambienteComRemoto();
    g(amb.dir, 'fetch', '-q', 'origin', 'refs/heads/main:refs/remotes/origin/main');
    // o remoto anda depois: a ponta local fica onde estava
    writeFileSync(join(semente, 'b.txt'), 'b\n');
    g(semente, 'add', '-A');
    g(semente, 'commit', '-q', '-m', 'feat: depois');
    const remotoAdiante = g(semente, 'rev-parse', 'main').trim();
    g(semente, 'push', '-q', g(amb.dir, 'remote', 'get-url', 'origin').trim(), 'main');
    assert.notEqual(remotoAdiante, main);
    const r = preparar(amb);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(r.j.criadas, [ORIGIN_HEAD], 'só o symref: a branch já existia');
    assert.equal(g(amb.dir, 'rev-parse', 'refs/remotes/origin/main').trim(), main, 'ref existente não é movida');
  });

  test('refs-nao-move-existente: origin/HEAD apontando para outra branch fica como está, e a saída diz a diferença', () => {
    const { amb } = ambienteComRemoto();
    g(amb.dir, 'fetch', '-q', 'origin', 'refs/heads/dev:refs/remotes/origin/dev');
    g(amb.dir, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/dev');
    const antes = refsDe(amb.dir);
    const r = preparar(amb);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(r.j.criadas, []);
    assert.deepEqual(r.j.diferenca, { local: 'refs/remotes/origin/dev', remoto: 'refs/remotes/origin/main' });
    assert.match(r.j.aviso.join(' '), /nunca muda ref existente/);
    assert.equal(refsDe(amb.dir), antes, 'nenhuma ref mudou (nem a main foi buscada)');
  });

  test('refs-symref-pendurado-outra-branch: recusa (rc 1) sem tocar nada; a saída manual, rodada como está em sh, bash e zsh, repara e o abrir deixa de avisar', () => {
    const { amb, main } = ambienteComRemoto();
    const gates = join(SCRIPT, '..', '..');
    const hostil = join(novoTmp('refs-pend-'), "pasta com espaço e 'aspa'");
    mkdirSync(hostil);
    for (const nome of ['scripts', 'lib', 'dist', 'package.json']) cpSync(join(gates, nome), join(hostil, nome), { recursive: true });
    const copia = join(hostil, 'scripts', 'loop.mjs');
    const rodarCopia = (...args) => spawnSync(process.execPath, [copia, ...args], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
    const avisa = () => {
      const a = rodarCopia('abrir', 'T1');
      assert.equal(a.status, 0, a.stdout + a.stderr);
      return (JSON.parse(a.stdout.trim()).aviso ?? []).some((x) => x.includes('refs preparar'));
    };
    for (const shell of ['/bin/sh', '/bin/bash', '/bin/zsh']) {
      if (shell !== '/bin/sh' && spawnSync(shell, ['-c', ':']).status !== 0) continue; // shell ausente nesta máquina
      g(amb.dir, 'update-ref', '-d', 'refs/remotes/origin/main');
      g(amb.dir, 'symbolic-ref', '-m', 'teste', ORIGIN_HEAD, 'refs/remotes/origin/dev'); // pendurado para outra branch: o remoto diz main
      const antes = [refsDe(amb.dir), g(amb.dir, 'symbolic-ref', ORIGIN_HEAD).trim()];
      const r = rodarCopia('refs', 'preparar');
      assert.equal(r.status, 1, `${shell}: ${r.stdout}${r.stderr}`);
      const j = JSON.parse(r.stdout.trim());
      assert.equal(j.ok, false);
      assert.equal(j.erro, 'refs_nao_preparadas');
      assert.deepEqual(j.criadas, []);
      assert.deepEqual(j.diferenca, { local: 'refs/remotes/origin/dev', remoto: 'refs/remotes/origin/main' });
      assert.deepEqual([refsDe(amb.dir), g(amb.dir, 'symbolic-ref', ORIGIN_HEAD).trim()], antes, `${shell}: nenhuma ref mudou, nem a main foi buscada`);
      assert.equal(avisa(), true, `${shell}: ponto de partida: o abrir ainda avisa`);
      assert.ok(j.manual.startsWith('git symbolic-ref --delete '), j.manual);
      assert.ok(j.manual.endsWith(' refs preparar'), j.manual);
      assert.ok(JSON.stringify(j).includes(`rode: ${JSON.stringify(j.manual).slice(1, -1)}`), `a saída manual vai também no texto: ${r.stdout}`);
      const manual = spawnSync(shell, ['-c', j.manual], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
      assert.equal(manual.status, 0, `${shell}: ${j.manual}\n${manual.stdout}${manual.stderr}`);
      assert.equal(g(amb.dir, 'symbolic-ref', ORIGIN_HEAD).trim(), 'refs/remotes/origin/main');
      assert.equal(g(amb.dir, 'rev-parse', 'refs/remotes/origin/main').trim(), main);
      const de2 = rodarCopia('refs', 'preparar');
      assert.equal(de2.status, 0, de2.stdout + de2.stderr);
      assert.equal(avisa(), false, `${shell}: depois do ok o abrir não avisa`);
      g(amb.dir, 'symbolic-ref', '--delete', ORIGIN_HEAD);
    }
  });

  test('refs-symref-resolve-outra-branch: o symref que RESOLVE para outra branch segue ok (rc 0), com a diferença e o aviso, sem tocar nada', () => {
    const { amb } = ambienteComRemoto();
    g(amb.dir, 'fetch', '-q', 'origin', 'refs/heads/dev:refs/remotes/origin/dev');
    g(amb.dir, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/dev');
    const antes = refsDe(amb.dir);
    const r = preparar(amb);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.ok, true);
    assert.equal(r.j.diferenca.local, 'refs/remotes/origin/dev');
    assert.equal(Object.hasOwn(r.j, 'manual'), false);
    assert.equal(refsDe(amb.dir), antes);
  });

  test('refs-symref-pendurado-outra-branch: o symref pendurado para outra branch, com o remoto são, recusa com a diferença e a saída manual, sem fetch nem escrita (git falso)', async () => {
    const chamadas = [];
    const rodar = (ls) => async (cmd, args) => {
      const a = args.slice(2);
      chamadas.push(a[0]);
      if (a[0] === 'symbolic-ref' && a[1] === '-q') return { rc: 0, stdout: 'refs/remotes/origin/dev\n', stderr: '' };
      if (a[0] === 'rev-parse') return { rc: 1, stdout: '', stderr: '' };
      if (a[0] === 'remote') return { rc: 0, stdout: 'x\n', stderr: '' };
      if (a[0] === 'ls-remote') return ls;
      return { rc: 0, stdout: '', stderr: '' };
    };
    {
      await assert.rejects(refs({ raizDe: () => '/x', Falha, rodar: rodar({ rc: 0, stdout: 'ref: refs/heads/main\tHEAD\nabc\tHEAD\n', stderr: '' }), env: {}, comando: 'CMD' }, ['preparar'], {}), (e) => {
        assert.equal(e.erro, 'refs_nao_preparadas');
        assert.deepEqual(e.extra.criadas, []);
        assert.deepEqual(e.extra.diferenca, { local: 'refs/remotes/origin/dev', remoto: 'refs/remotes/origin/main' });
        assert.equal(e.extra.manual, 'git symbolic-ref --delete refs/remotes/origin/HEAD && CMD');
        return true;
      });
    }
    assert.equal(chamadas.includes('fetch'), false, 'nenhum fetch');
  });

  test('refs-leitura-falha: symbolic-ref ok e rev-parse com rc 128 (erro ou prazo) ⇒ refs_nao_preparadas e nenhum fetch', async () => {
    const chamadas = [];
    const rodar = async (cmd, args) => {
      const a = args.slice(2);
      chamadas.push(a[0]);
      if (a[0] === 'symbolic-ref' && a[1] === '-q') return { rc: 0, stdout: 'refs/remotes/origin/main\n', stderr: '' };
      if (a[0] === 'rev-parse') return { rc: 128, stdout: '', stderr: '' };
      if (a[0] === 'remote') return { rc: 0, stdout: 'x\n', stderr: '' };
      if (a[0] === 'ls-remote') return { rc: 0, stdout: 'ref: refs/heads/main\tHEAD\nabc\tHEAD\n', stderr: '' };
      return { rc: 0, stdout: '', stderr: '' };
    };
    await assert.rejects(refs({ raizDe: () => '/x', Falha, rodar, env: {} }, ['preparar'], {}), (e) => {
      assert.equal(e.erro, 'refs_nao_preparadas');
      assert.match(e.message, /não consegui ler as refs/);
      return true;
    });
    assert.equal(chamadas.includes('fetch'), false, 'nenhum fetch');
    assert.equal(chamadas.includes('ls-remote'), false, 'nem chegou ao remoto');
  });

  test('refs-symref-pendurado: o symref igual ao alvo do remoto e o alvo ausente ⇒ busca só a branch, sem tocar o symref; o abrir seguinte não avisa', () => {
    const { amb, main } = ambienteComRemoto();
    g(amb.dir, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/main'); // aponta para o alvo certo, que não foi buscado
    assert.equal(amb.cli(['abrir', 'T1']).j.aviso.some((a) => a.includes('refs preparar')), true, 'ponto de partida: o abrir avisa');
    const r = preparar(amb);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.ok, true);
    assert.deepEqual(r.j.criadas, ['refs/remotes/origin/main'], 'só a branch: o symref já existia');
    assert.equal(r.j.ja_existia, true);
    assert.equal(r.j.comparado, true);
    assert.equal(g(amb.dir, 'rev-parse', 'refs/remotes/origin/main').trim(), main, 'a ponta é a do remoto');
    assert.equal(g(amb.dir, 'symbolic-ref', ORIGIN_HEAD).trim(), 'refs/remotes/origin/main', 'o symref não mudou');
    const a = amb.cli(['abrir', 'T3']);
    assert.equal(a.rc, 0, a.out + a.err);
    assert.equal((a.j.aviso ?? []).some((x) => x.includes('refs preparar')), false, `o abrir não avisa mais: ${JSON.stringify(a.j.aviso)}`);
    const depois = refsDe(amb.dir);
    const de2 = preparar(amb);
    assert.deepEqual(de2.j.criadas, [], 'a 2ª vez não muda nada');
    assert.equal(refsDe(amb.dir), depois);
  });

  test('refs-symref-pendurado: com o alvo ausente e o remoto fora, ausente ou sem HEAD ⇒ refs_nao_preparadas (rc 1), nunca ok, e nenhuma ref muda', () => {
    const casos = {
      'remoto fora': (amb) => g(amb.dir, 'remote', 'set-url', 'origin', join(amb.dir, 'nao-existe.git')),
      'remoto ausente': (amb) => g(amb.dir, 'remote', 'remove', 'origin'),
      'remoto sem HEAD': (amb) => {
        const vazio = join(novoTmp('refs-vazio-'), 'vazio.git');
        g(amb.dir, 'init', '-q', '--bare', '-b', 'main', vazio);
        g(amb.dir, 'remote', 'set-url', 'origin', vazio);
      },
    };
    for (const [nome, mexer] of Object.entries(casos)) {
      const { amb } = ambienteComRemoto();
      g(amb.dir, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/main');
      mexer(amb);
      const antes = [refsDe(amb.dir), g(amb.dir, 'symbolic-ref', ORIGIN_HEAD).trim()];
      const r = preparar(amb);
      assert.equal(r.rc, 1, `${nome}: ${r.out}${r.err}`);
      assert.equal(r.j.ok, false, nome);
      assert.equal(r.j.erro, 'refs_nao_preparadas', nome);
      assert.deepEqual([refsDe(amb.dir), g(amb.dir, 'symbolic-ref', ORIGIN_HEAD).trim()], antes, `${nome}: nada mudou`);
    }
  });

  test('refs-symref-pendurado: o symref igual ao alvo e a busca que falha ⇒ refs_nao_preparadas, sem criadas (módulo com git falso)', async () => {
    const rodar = async (cmd, args) => {
      const a = args.slice(2);
      if (a[0] === 'symbolic-ref' && a[1] === '-q') return { rc: 0, stdout: 'refs/remotes/origin/main\n', stderr: '' };
      if (a[0] === 'rev-parse') return { rc: 1, stdout: '', stderr: '' }; // pendurado: nem o symref nem o alvo resolvem
      if (a[0] === 'remote') return { rc: 0, stdout: 'x\n', stderr: '' };
      if (a[0] === 'ls-remote') return { rc: 0, stdout: 'ref: refs/heads/main\tHEAD\nabc\tHEAD\n', stderr: '' };
      if (a[0] === 'fetch') return { rc: 1, stdout: '', stderr: 'fatal: https://u:senha@host/x' };
      return { rc: 0, stdout: '', stderr: '' };
    };
    await assert.rejects(refs({ raizDe: () => '/x', Falha, rodar, env: {} }, ['preparar'], {}), (e) => {
      assert.equal(e.erro, 'refs_nao_preparadas');
      assert.deepEqual(e.extra.criadas, []);
      assert.equal(e.message.includes('senha'), false);
      return true;
    });
  });

  test('refs-git-sem-prompt: todo git do módulo leva GIT_TERMINAL_PROMPT=0 (remoto que pede senha não prende o terminal)', async () => {
    const envs = [];
    const rodar = async (cmd, args, opts) => {
      envs.push(opts.env);
      const a = args.slice(2);
      if (a[0] === 'symbolic-ref' && a[1] === '-q') return { rc: 1, stdout: '', stderr: '' };
      if (a[0] === 'rev-parse') return { rc: 1, stdout: '', stderr: '' };
      if (a[0] === 'remote') return { rc: 0, stdout: 'x\n', stderr: '' };
      if (a[0] === 'ls-remote') return { rc: 0, stdout: 'ref: refs/heads/main\tHEAD\nabc\tHEAD\n', stderr: '' };
      return { rc: 0, stdout: '', stderr: '' };
    };
    await assert.rejects(refs({ raizDe: () => '/x', Falha, rodar, env: { GIT_TERMINAL_PROMPT: '1', OUTRA: 'v' } }, ['preparar'], {}));
    assert.ok(envs.length >= 4, `rodou ${envs.length} comandos`);
    for (const e of envs) {
      assert.equal(e.GIT_TERMINAL_PROMPT, '0', 'mesmo com o ambiente do chamador pedindo prompt');
      assert.equal(e.OUTRA, 'v', 'o resto do ambiente segue');
    }
  });

  test('refs-fetch-so-a-ref-pedida: com remote.origin.fetch para outro destino, a busca da branch padrão não move nenhuma outra ref (medido com remoto local)', () => {
    const { amb } = ambienteComRemoto();
    g(amb.dir, 'config', '--replace-all', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/outro/main');
    g(amb.dir, 'fetch', '-q', 'origin'); // `outro/main` nasce na ponta antiga
    const clone = join(novoTmp('refs-avanca-'), 'c');
    g(amb.dir, 'clone', '-q', g(amb.dir, 'remote', 'get-url', 'origin').trim(), clone);
    g(clone, 'config', 'user.email', 't@t');
    g(clone, 'config', 'user.name', 't');
    g(clone, 'config', 'commit.gpgsign', 'false');
    writeFileSync(join(clone, 'novo.txt'), 'n\n');
    g(clone, 'add', '-A');
    g(clone, 'commit', '-q', '-m', 'feat: avanca');
    g(clone, 'push', '-q', 'origin', 'main');
    const foraDeOrigin = () => g(amb.dir, 'for-each-ref', '--format=%(refname) %(objectname)').split('\n').filter((l) => !l.startsWith('refs/remotes/origin/')).join('\n');
    const antes = foraDeOrigin();
    assert.match(antes, /refs\/remotes\/outro\/main /, 'ponto de partida: a outra ref existe');
    const r = preparar(amb);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(foraDeOrigin(), antes, 'nenhuma ref fora de origin/* mudou');
    assert.deepEqual(r.j.criadas, ['refs/remotes/origin/main', ORIGIN_HEAD]);
  });

  test('refs-sem-remoto-recusa: repositório sem origin ⇒ refs_nao_preparadas, rc 1, nenhuma ref', () => {
    const amb = ambiente();
    const antes = semEfeito(amb);
    const r = preparar(amb);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.ok, false);
    assert.equal(r.j.erro, 'refs_nao_preparadas');
    assert.deepEqual(r.j.criadas, []);
    assert.equal(refsDe(amb.dir), '');
    assert.deepEqual(semEfeito(amb), antes);
  });

  test('refs-rede-falha-nada-muda: remoto que não responde ⇒ refs_nao_preparadas, 0 refs novas, e a URL (com credencial) nunca sai', () => {
    const amb = ambiente();
    g(amb.dir, 'remote', 'add', 'origin', '/nao/existe/token-segredo-123/remoto.git');
    const r = preparar(amb);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'refs_nao_preparadas');
    assert.deepEqual(r.j.criadas, []);
    assert.equal(refsDe(amb.dir), '');
    assert.equal((r.out + r.err).includes('token-segredo-123'), false, 'a URL do remoto não entra na saída');
  });

  test('refs-rede-falha-nada-muda: remoto sem branch padrão (vazio) ⇒ refs_nao_preparadas', () => {
    const amb = ambiente();
    const vazio = join(novoTmp('refs-vazio-'), 'vazio.git');
    g(amb.dir, 'init', '-q', '--bare', '-b', 'main', vazio);
    g(amb.dir, 'remote', 'add', 'origin', vazio);
    const r = preparar(amb);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'refs_nao_preparadas');
    assert.equal(refsDe(amb.dir), '');
  });

  test('refs-rede-falha-nada-muda: com a ref já presente e o remoto fora, não finge comparação nem altera nada', () => {
    const { amb } = ambienteComRemoto();
    assert.equal(preparar(amb).rc, 0);
    const antes = refsDe(amb.dir);
    g(amb.dir, 'remote', 'set-url', 'origin', '/nao/existe/remoto.git');
    const r = preparar(amb);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.comparado, false);
    assert.deepEqual(r.j.criadas, []);
    assert.match(r.j.aviso.join(' '), /não respondeu/);
    assert.equal(refsDe(amb.dir), antes);
  });

  test('refs-rede-falha-nada-muda: com a ref presente e o remoto sem branch padrão (vazio), diz que não comparou; sem remoto nenhum também', () => {
    const { amb } = ambienteComRemoto();
    assert.equal(preparar(amb).rc, 0);
    const antes = refsDe(amb.dir);
    const vazio = join(novoTmp('refs-vazio2-'), 'vazio.git');
    g(amb.dir, 'init', '-q', '--bare', '-b', 'main', vazio);
    g(amb.dir, 'remote', 'set-url', 'origin', vazio);
    const r = preparar(amb);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.comparado, false);
    assert.match(r.j.aviso.join(' '), /não informou a branch padrão/);
    const solto = ambiente(); // sem remoto algum, mas com a ref (como um clone cujo origin foi trocado de nome)
    g(solto.dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    g(solto.dir, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/main');
    const sem = solto.cli(['refs', 'preparar']);
    assert.equal(sem.rc, 0, sem.out + sem.err);
    assert.equal(sem.j.comparado, false, 'sem remoto e com a ref: nada a comparar, nada a criar');
    assert.equal(sem.j.ja_existia, true);
  });

  test('refs-rede-falha-nada-muda: a busca que falha depois do ls-remote não liga o symref (módulo com git falso)', async () => {
    const chamadas = [];
    const rodar = async (cmd, args) => {
      const a = args.slice(2); // sem `-C <raiz>`
      chamadas.push(a.join(' '));
      if (a[0] === 'symbolic-ref' && a[1] === '-q') return { rc: 1, stdout: '', stderr: '' };
      if (a[0] === 'rev-parse') return { rc: 1, stdout: '', stderr: '' };
      if (a[0] === 'remote') return { rc: 0, stdout: 'x\n', stderr: '' };
      if (a[0] === 'ls-remote') return { rc: 0, stdout: 'ref: refs/heads/main\tHEAD\nabc\tHEAD\n', stderr: '' };
      if (a[0] === 'fetch') return { rc: 1, stdout: '', stderr: 'fatal: https://u:senha@host/x' };
      return { rc: 0, stdout: '', stderr: '' };
    };
    await assert.rejects(refs({ raizDe: () => '/x', Falha, rodar, env: {} }, ['preparar'], {}), (e) => {
      assert.equal(e.erro, 'refs_nao_preparadas');
      assert.equal(e.message.includes('senha'), false, 'o texto de erro do git não entra na mensagem');
      return true;
    });
    assert.ok(chamadas.includes('fetch --no-tags --refmap= origin refs/heads/main:refs/remotes/origin/main'), `a busca é sem "+" (nunca força): ${JSON.stringify(chamadas)}`);
    assert.equal(chamadas.some((c) => c.startsWith('symbolic-ref') && !c.includes('-q')), false, 'não ligou o symref');
  });

  test('refs-rede-falha-nada-muda: o symref que falha depois da busca diz o que ficou', async () => {
    const rodar = async (cmd, args) => {
      const a = args.slice(2);
      if (a[0] === 'symbolic-ref' && a[1] === '-q') return { rc: 1, stdout: '', stderr: '' };
      if (a[0] === 'symbolic-ref') return { rc: 1, stdout: '', stderr: '' };
      if (a[0] === 'rev-parse') return { rc: a[3] === 'refs/remotes/origin/main' && buscou ? 0 : 1, stdout: '', stderr: '' };
      if (a[0] === 'remote') return { rc: 0, stdout: 'x\n', stderr: '' };
      if (a[0] === 'ls-remote') return { rc: 0, stdout: 'ref: refs/heads/main\tHEAD\nabc\tHEAD\n', stderr: '' };
      if (a[0] === 'fetch') { buscou = true; return { rc: 0, stdout: '', stderr: '' }; }
      return { rc: 0, stdout: '', stderr: '' };
    };
    let buscou = false;
    await assert.rejects(refs({ raizDe: () => '/x', Falha, rodar, env: {} }, ['preparar'], {}), (e) => {
      assert.equal(e.erro, 'refs_nao_preparadas');
      assert.deepEqual(e.extra.criadas, ['refs/remotes/origin/main']);
      assert.match(e.message, /já foi buscada e ficou/);
      return true;
    });
  });

  test('refs-nunca-move: a busca usa refspec sem `+` e o symref nunca é regravado quando já existe (git falso registra os argumentos)', async () => {
    const chamadas = [];
    const rodar = async (cmd, args) => {
      const a = args.slice(2);
      chamadas.push(a);
      if (a[0] === 'symbolic-ref' && a[1] === '-q') return { rc: 0, stdout: 'refs/remotes/origin/dev\n', stderr: '' };
      if (a[0] === 'rev-parse') return { rc: 0, stdout: 'abc\n', stderr: '' };
      if (a[0] === 'remote') return { rc: 0, stdout: 'x\n', stderr: '' };
      if (a[0] === 'ls-remote') return { rc: 0, stdout: 'ref: refs/heads/main\tHEAD\nabc\tHEAD\n', stderr: '' };
      return { rc: 0, stdout: '', stderr: '' };
    };
    const r = await refs({ raizDe: () => '/x', Falha, rodar, env: {} }, ['preparar'], {});
    assert.deepEqual(r.criadas, []);
    assert.equal(chamadas.some((a) => a[0] === 'fetch' || (a[0] === 'symbolic-ref' && a[1] !== '-q') || a[0] === 'update-ref'), false, 'existente: nenhuma escrita');
  });

  test('refs-forma: só `preparar`, sem posicional nem flag; e fora de repositório diz fora_de_repo', () => {
    const amb = ambiente();
    for (const args of [['refs'], ['refs', 'preparar', 'x'], ['refs', 'limpar'], ['refs', 'preparar', '--entrega', 'GM-10'], ['refs', '--entrega', 'GM-10', 'preparar']]) {
      const r = amb.cli(args);
      assert.equal(r.rc, 2, `${args.join(' ')}: ${r.out}`);
      assert.equal(r.j.erro, 'uso');
    }
    const fora = spawnSync(process.execPath, [SCRIPT, 'refs', 'preparar'], { cwd: novoTmp('refs-fora-'), encoding: 'utf8' });
    assert.equal(fora.status, 1);
    assert.equal(JSON.parse(fora.stdout).erro, 'fora_de_repo');
  });

  test('ramo-padrao: só ramo seguro vira refspec e symref (`..`, `--`, `.lock`, barra e `@{` recusados)', () => {
    assert.equal(ramoPadraoDe('ref: refs/heads/main\tHEAD\nabc\tHEAD\n'), 'main');
    assert.equal(ramoPadraoDe('ref: refs/heads/enabler/GM-27-x\tHEAD\n'), 'enabler/GM-27-x');
    for (const ruim of ['--upload-pack=x', 'a..b', 'a//b', '/a', 'a/', 'a.', 'a.lock', 'a/b.lock/c', 'a/.b', 'a@{1}', 'a b', '']) {
      assert.equal(ramoValido(ruim), false, ruim);
      assert.equal(ramoPadraoDe(`ref: refs/heads/${ruim}\tHEAD\n`), null, ruim);
    }
    assert.equal(ramoPadraoDe(''), null);
    assert.equal(ramoPadraoDe('abc\tHEAD\n'), null);
  });
});

describe('abrir avisa a ref de origem que falta', () => {
  test('abrir-avisa-sem-origin-head: sem a ref, o aviso diz o que fica desligado e traz o comando exato; o abrir segue', () => {
    const amb = ambiente();
    const r = amb.cli(['abrir', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.aviso.length, 1, JSON.stringify(r.j.aviso));
    const a = r.j.aviso[0];
    assert.ok(a.includes(`node ${SCRIPT} refs preparar`), `comando exato: ${a}`);
    for (const desligado of ['autonomia', 'permitidos', 'Sombra']) assert.ok(a.includes(desligado), `${desligado} em: ${a}`);
    assert.ok(amb.branches().includes('wt/GM-10-T1'), 'o aviso não impede o abrir');
  });

  test('abrir-avisa-sem-origin-head: o comando do aviso, rodado, cria a ref e o abrir seguinte não avisa mais', () => {
    const { amb } = ambienteComRemoto();
    const a1 = amb.cli(['abrir', 'T1']);
    assert.equal(a1.j.aviso.length, 1);
    const comando = a1.j.aviso[0].split('rode: ')[1].split(' ');
    assert.equal(comando[0], 'node');
    const rodou = spawnSync(comando[0], [...comando.slice(1)], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
    assert.equal(rodou.status, 0, rodou.stdout + rodou.stderr);
    const a2 = amb.cli(['abrir', 'T3']);
    assert.equal(a2.rc, 0, a2.out + a2.err);
    assert.equal(Object.hasOwn(a2.j, 'aviso'), false, JSON.stringify(a2.j.aviso));
  });

  test('abrir-avisa-sem-origin-head: o comando do aviso cita o caminho do script e roda no shell com espaço e aspa simples no caminho', () => {
    const { amb } = ambienteComRemoto();
    const gates = join(SCRIPT, '..', '..');
    const hostil = join(novoTmp('refs-hostil-'), "pasta com espaço e 'aspa'");
    mkdirSync(hostil);
    for (const nome of ['scripts', 'lib', 'dist', 'package.json']) cpSync(join(gates, nome), join(hostil, nome), { recursive: true });
    const copia = join(hostil, 'scripts', 'loop.mjs');
    const a = spawnSync(process.execPath, [copia, 'abrir', 'T1'], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
    assert.equal(a.status, 0, a.stdout + a.stderr);
    const aviso = JSON.parse(a.stdout.trim()).aviso.find((x) => x.includes('refs preparar'));
    assert.ok(aviso, a.stdout);
    const comando = aviso.split('rode: ')[1];
    assert.notEqual(comando, `node ${copia} refs preparar`, 'o caminho com espaço e aspa não vai cru');
    assert.equal(comando.endsWith(' refs preparar'), true, comando);
    const rodou = spawnSync('/bin/sh', ['-c', comando], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
    assert.equal(rodou.status, 0, `${comando}\n${rodou.stdout}${rodou.stderr}`);
    assert.deepEqual(JSON.parse(rodou.stdout.trim()).criadas, ['refs/remotes/origin/main', ORIGIN_HEAD], 'o shell recebeu UM argumento de caminho e o script rodou');
  });

  test('abrir-avisa-sem-origin-head: o aviso vale também no abrir repetido (task já aberta) e o texto do motivo é o da lib', () => {
    const amb = ambiente();
    assert.equal(lerConfigOrigin(amb.dir).motivo, MOTIVO_SEM_ORIGIN_HEAD, 'o texto que o `abrir` compara é o que lib/config.mjs devolve');
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const outra = amb.cli(['abrir', 'T1']);
    assert.equal(outra.rc, 0, outra.out + outra.err);
    assert.ok((outra.j.aviso ?? []).some((a) => a.includes('refs preparar')), JSON.stringify(outra.j));
  });

  test('abrir-nao-avisa-quando-a-ref-existe: com a ref e a config nela, sem aviso; ref sem a config é outro caso e não leva este aviso', () => {
    const amb = ambiente();
    g(amb.dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    g(amb.dir, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/main');
    const ok = amb.cli(['abrir', 'T1']);
    assert.equal(ok.rc, 0, ok.out + ok.err);
    assert.equal(Object.hasOwn(ok.j, 'aviso'), false, JSON.stringify(ok.j.aviso));
    // a ref aponta para um commit sem harness.config.json: outro motivo, outro aviso (T6), nunca este
    const vazio = g(amb.dir, 'commit-tree', '4b825dc642cb6eb9a060e54bf8d69288fbee4904', '-m', 'vazio').trim();
    g(amb.dir, 'update-ref', 'refs/remotes/origin/main', vazio);
    assert.notEqual(lerConfigOrigin(amb.dir).motivo, MOTIVO_SEM_ORIGIN_HEAD);
    const sem = amb.cli(['abrir', 'T3']);
    assert.equal(sem.rc, 0, sem.out + sem.err);
    assert.equal((sem.j.aviso ?? []).some((a) => a.includes('refs preparar')), false);
  });
});

describe('comandos novos ligados ao despacho', () => {
  // GM-27 T11: `recurso` saiu da lista de módulos vazios; o corpo dele tem testes em gate-restauro.test.mjs. GM-32 T17: `esperar` também saiu (loop-espera.test.mjs); GM-32 T15: `mutar` e `mutacoes` também (loop-mutacoes.test.mjs).
  test('mutar-e-mutacoes-no-despacho-chegam-ao-corpo (GM-32 T15): cada comando ligado ao despacho responde com a recusa do corpo real (nunca nao_implementado, nunca uso), sem gravar, em branch de entrega (lê o diário) e fora dela (não acha a entrega)', () => {
    for (const branch of ['enabler/GM-10-loop', 'main']) {
      const amb = ambiente({ branch });
      const antes = bytesDoDiario(amb);
      const efeito = semEfeito(amb);
      const esperado = branch === 'main' ? 'entrega_nao_inferida' : null;
      for (const [args, daBranch] of [[['mutar', 'T1', 'nome'], 'sem_conclusao'], [['mutar', 'T1', '--arquivo', 'm.json'], 'sem_conclusao'], [['mutacoes', 'T1', '--de', 'm.json'], 'sem_campo_mutacoes']]) {
        const r = amb.cli(args);
        assert.equal(r.rc, 1, `${branch} ${args.join(' ')}: ${r.out}${r.err}`);
        assert.equal(r.j.ok, false);
        assert.notEqual(r.j.erro, 'nao_implementado', args.join(' '));
        assert.equal(r.j.erro, esperado ?? daBranch, `${branch} ${args.join(' ')}`);
      }
      assert.deepEqual(bytesDoDiario(amb), antes, 'nenhum byte do diário mudou');
      assert.deepEqual(semEfeito(amb), efeito);
    }
  });

  test('assumir-no-espec-nao-e-uso: `assumir <task> --sessao <id>` entra no ESPEC e chega ao corpo real (não é uso nem nao_implementado: o módulo deixou de ser vazio na T33)', () => {
    assert.deepEqual(ESPEC_DO_CLI.assumir, { pos: 1, flags: ['entrega', 'sessao'] });
    const amb = ambiente();
    const r = amb.cli(['assumir', 'T1', '--sessao', 's1']);
    assert.notEqual(r.j.erro, 'nao_implementado', 'o corpo do assumir existe');
    assert.notEqual(r.j.erro, 'uso');
    assert.equal(r.j.erro, 'nao_em_voo', 'T1 não está em voo neste diário: recusa do corpo real, sem gravar');
    assert.equal(r.rc, 1);
    // a forma segue conferida: sem a task, ou com task a mais, é uso (rc 2)
    for (const args of [['assumir'], ['assumir', 'T1', 'T2'], ['assumir', 'T1', '--motivo', 'x']]) {
      const u = amb.cli(args);
      assert.equal(u.rc, 2, args.join(' '));
      assert.equal(u.j.erro, 'uso');
    }
  });

  test('esperar-no-despacho-chega-ao-corpo (GM-32 T17): `esperar` ligado ao despacho responde com a recusa do corpo real (nunca nao_implementado, nunca uso), sem gravar, em branch de entrega (lê o diário) e fora dela (não acha a entrega)', () => {
    for (const branch of ['enabler/GM-10-loop', 'main']) {
      const amb = ambiente({ branch });
      const antes = bytesDoDiario(amb);
      const efeito = semEfeito(amb);
      const sem = amb.cli(['esperar', '--encerrar', 'recurso', '--task', 'T1']);
      assert.deepEqual([sem.rc, sem.j.erro], [1, branch === 'main' ? 'entrega_nao_inferida' : 'sem_espera_vigente'], `${branch}: ${sem.out}`);
      const longe = amb.cli(['esperar', '--motivo', 'recurso', '--ref', 'r', '--ate', '2020-01-01T00:00:00Z']);
      assert.deepEqual([longe.rc, longe.j.erro], [1, 'prazo_no_passado'], `${branch}: ${longe.out}`);
      const uso = amb.cli(['esperar', '--motivo', 'recurso']);
      assert.deepEqual([uso.rc, uso.j.erro], [2, 'uso'], `${branch}: ${uso.out}`);
      assert.deepEqual(bytesDoDiario(amb), antes, 'nenhum byte do diário mudou');
      assert.deepEqual(semEfeito(amb), efeito);
    }
  });

  test('modulo-corpo-recusa-a-forma: a função de `mutar` e de `mutacoes` recusa a forma por uso (rc 2), sem tocar em gravar, no diário nem no plano (GM-32 T15: o corpo deixou de lançar nao_implementado)', async () => {
    const intocavel = () => { throw new Error('a recusa de forma não grava nem lê'); };
    const deps = { Falha, gravar: intocavel, gravarSemPlano: intocavel, lerDiarioEstrito: intocavel, carregarPlano: intocavel, contexto: intocavel, raizDe: intocavel, rodar: intocavel, agora: intocavel, env: {} };
    const funcoes = [['mutar', mutacoes.mutar], ['mutacoes', mutacoes.mutacoes]];
    for (const [nome, fn] of funcoes) {
      await assert.rejects(fn(deps, [], {}), (e) => {
        assert.equal(e.erro, 'uso', nome);
        assert.equal(e.rc, 2, nome);
        assert.ok(e.message.includes(nome), `${nome}: ${e.message}`);
        return true;
      });
    }
  });

  test('modulo-vazio-cabecalho: o cabeçalho de cada módulo vazio cita todas as chaves de `deps` que o `comandoDeModulo` injeta (e nenhuma que ele não injeta)', () => {
    const fonte = readFileSync(SCRIPT, 'utf8');
    const bloco = /async function comandoDeModulo[^{]*\{\s*const deps = \{\n([\s\S]*?)\n  \};/.exec(fonte)?.[1];
    assert.ok(bloco, 'achou o objeto deps do comandoDeModulo');
    // `contexto: (extra = {}) => ...` leva vírgula e chave: tira o corpo das arrow antes de separar as chaves
    const chaves = bloco.replace(/\(extra = \{\}\) => contexto\([^)]*\{[^}]*\}\)/, 'F').split(',').map((x) => x.trim().split(':')[0].trim()).filter(Boolean);
    assert.deepEqual(chaves.sort(), ['Falha', 'agora', 'carregarPlano', 'contexto', 'cwd', 'env', 'flags', 'gravar', 'gravarSemPlano', 'lerDiarioEstrito', 'raizDe', 'rodar']);
    for (const m of ['dono', 'mutacoes', 'recurso', 'espera']) {
      const texto = readFileSync(join(SCRIPT, '..', `loop-${m}.mjs`), 'utf8');
      const cab = texto.slice(0, texto.indexOf('*/'));
      for (const k of chaves) assert.ok(cab.includes(`\`${k}\``), `loop-${m}: o cabeçalho não cita ${k}`);
      assert.equal(cab.includes('raizPrincipal'), false, `loop-${m}: raizPrincipal não é chave de deps`);
    }
  });

  test('varredura-do-espec: os 6 comandos novos estão no ESPEC com a forma da task e todos passam pela conferência de argumentos', () => {
    assert.deepEqual(ESPEC_DO_CLI.refs, { pos: null, subs: ['preparar'], flags: [] });
    assert.deepEqual(ESPEC_DO_CLI.mutar, { pos: null, flags: ['entrega', 'sessao', 'arquivo'] });
    assert.deepEqual(ESPEC_DO_CLI.mutacoes, { pos: 1, flags: ['entrega', 'sessao', 'de'] });
    assert.deepEqual(ESPEC_DO_CLI.recurso, { pos: null, subs: ['limpar'], flags: ['entrega', 'sessao'] });
    assert.deepEqual(ESPEC_DO_CLI.esperar, { pos: 0, flags: ['entrega', 'sessao', 'motivo', 'ref', 'ate', 'task', 'encerrar', 'decisao'] });
    const amb = ambiente();
    for (const nome of COMANDOS_NOVOS) {
      assert.ok(Object.hasOwn(ESPEC_DO_CLI, nome), `${nome} no ESPEC`);
      const sub = ESPEC_DO_CLI[nome].subs?.[0];
      const r = amb.cli([nome, ...(sub === undefined ? [] : [sub]), '--flag-que-nao-existe', 'x']);
      assert.equal(r.rc, 2, `${nome}: flag desconhecida é uso`);
      assert.equal(r.j.erro, 'uso');
    }
    // `assumir` (fora de COMANDOS_NOVOS desde a T33): flag desconhecida é uso e o texto de uso o cita
    const u = amb.cli(['assumir', 'T1', '--flag-que-nao-existe', 'x']);
    assert.equal(u.rc, 2, 'assumir: flag desconhecida é uso');
    assert.equal(u.j.erro, 'uso');
    const lido = readFileSync(SCRIPT, 'utf8');
    assert.ok(lido.includes('assumir'), 'assumir no texto de uso');
    for (const nome of COMANDOS_NOVOS) assert.ok(lido.includes(`${nome === 'refs' ? 'refs preparar' : nome === 'recurso' ? 'recurso limpar' : nome}`), `${nome} no texto de uso`);
  });
});
