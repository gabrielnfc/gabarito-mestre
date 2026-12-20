// GM-27 T5 (REQ-SEG-2, #83): `loop.mjs refs preparar`, o aviso do `abrir` e a ligação dos 6 comandos novos ao despacho do CLI.
// Repositórios SÓ temporários, com remoto LOCAL (pasta bare): nenhum teste mexe nas refs do repositório real nem acessa a rede.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { lerConfigOrigin } from '../lib/config.mjs';
import { ESPEC_DO_CLI, Falha } from '../scripts/loop.mjs';
import * as dono from '../scripts/loop-dono.mjs';
import * as espera from '../scripts/loop-espera.mjs';
import * as mutacoes from '../scripts/loop-mutacoes.mjs';
import * as recurso from '../scripts/loop-recurso.mjs';
import { MOTIVO_SEM_ORIGIN_HEAD, ramoPadraoDe, ramoValido, refs } from '../scripts/loop-refs.mjs';
import { SCRIPT, ambiente, bytesDoDiario, g, novoTmp, semEfeito } from './_loop-cli-helpers.mjs';

const ORIGIN_HEAD = 'refs/remotes/origin/HEAD';
const COMANDOS_NOVOS = ['refs', 'assumir', 'mutar', 'mutacoes', 'recurso', 'esperar'];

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

  test('refs-nao-move-existente: o symref pendurado (a branch alvo falta) também não troca de alvo', () => {
    const { amb } = ambienteComRemoto();
    g(amb.dir, 'symbolic-ref', ORIGIN_HEAD, 'refs/remotes/origin/dev'); // aponta para uma branch que não foi buscada
    const antes = g(amb.dir, 'symbolic-ref', ORIGIN_HEAD).trim();
    const r = preparar(amb);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(r.j.criadas, []);
    assert.equal(r.j.diferenca.local, 'refs/remotes/origin/dev');
    assert.equal(g(amb.dir, 'symbolic-ref', ORIGIN_HEAD).trim(), antes);
    assert.equal(refsDe(amb.dir).includes('refs/remotes/origin/main'), false, 'nada foi buscado');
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
    assert.ok(chamadas.includes('fetch --no-tags origin refs/heads/main:refs/remotes/origin/main'), `a busca é sem "+" (nunca força): ${JSON.stringify(chamadas)}`);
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
  const CASOS = [
    ['assumir', 'T1', '--sessao', 's1'],
    ['assumir', 'T1'],
    ['mutar', 'T1', 'nome'],
    ['mutar', 'T1', '--arquivo', 'm.json'],
    ['mutacoes', 'T1', '--de', 'm.json'],
    ['recurso', 'limpar', 'db'],
    ['esperar', '--motivo', 'ci', '--ref', 'r', '--ate', '12:00'],
    ['esperar', '--encerrar', 'ci', '--task', 'T1'],
  ];

  test('modulo-vazio-recusa: cada comando novo responde nao_implementado, rc 1, sem gravar nada (nem na entrega, nem na árvore)', () => {
    for (const branch of ['enabler/GM-10-loop', 'main']) {
      const amb = ambiente({ branch });
      const antes = bytesDoDiario(amb);
      const efeito = semEfeito(amb);
      for (const args of CASOS) {
        const r = amb.cli(args);
        assert.equal(r.rc, 1, `${branch} ${args.join(' ')}: ${r.out}${r.err}`);
        assert.equal(r.j.ok, false);
        assert.equal(r.j.erro, 'nao_implementado', args.join(' '));
      }
      assert.deepEqual(bytesDoDiario(amb), antes, 'nenhum byte do diário mudou');
      assert.deepEqual(semEfeito(amb), efeito);
    }
  });

  test('assumir-no-espec-nao-e-uso: `assumir <task> --sessao <id>` entra no ESPEC e responde nao_implementado, nunca uso (a T36 roda o comando da skill de verdade)', () => {
    assert.deepEqual(ESPEC_DO_CLI.assumir, { pos: 1, flags: ['entrega', 'sessao'] });
    const amb = ambiente();
    const r = amb.cli(['assumir', 'T1', '--sessao', 's1']);
    assert.equal(r.rc, 1);
    assert.equal(r.j.erro, 'nao_implementado');
    assert.notEqual(r.j.erro, 'uso');
    // a forma segue conferida: sem a task, ou com task a mais, é uso (rc 2)
    for (const args of [['assumir'], ['assumir', 'T1', 'T2'], ['assumir', 'T1', '--motivo', 'x']]) {
      const u = amb.cli(args);
      assert.equal(u.rc, 2, args.join(' '));
      assert.equal(u.j.erro, 'uso');
    }
  });

  test('modulo-vazio-recusa: a função de cada módulo lança nao_implementado (rc 1) sem tocar em gravar, no diário nem no plano', async () => {
    const intocavel = () => { throw new Error('um módulo vazio não grava nem lê'); };
    const deps = { Falha, gravar: intocavel, gravarSemPlano: intocavel, lerDiarioEstrito: intocavel, carregarPlano: intocavel, contexto: intocavel, raizDe: intocavel, rodar: intocavel, agora: intocavel, env: {} };
    const funcoes = [['assumir', dono.assumir], ['mutar', mutacoes.mutar], ['mutacoes', mutacoes.mutacoes], ['recurso', recurso.recurso], ['esperar', espera.esperar]];
    for (const [nome, fn] of funcoes) {
      await assert.rejects(fn(deps, [], {}), (e) => {
        assert.equal(e.erro, 'nao_implementado', nome);
        assert.equal(e.rc, 1, nome);
        assert.ok(e.message.startsWith(nome), `${nome}: ${e.message}`);
        return true;
      });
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
    const lido = readFileSync(SCRIPT, 'utf8');
    for (const nome of COMANDOS_NOVOS) assert.ok(lido.includes(`${nome === 'refs' ? 'refs preparar' : nome === 'recurso' ? 'recurso limpar' : nome}`), `${nome} no texto de uso`);
  });
});
