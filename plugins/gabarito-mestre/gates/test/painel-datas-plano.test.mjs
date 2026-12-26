/**
 * `projetoDoRepo`: a data do último commit do `plano.json` só serve para escolher entre versões DIFERENTES do mesmo plano. Com a mesma versão em toda
 * worktree, nenhuma consulta ao git: eram entregas × worktrees processos por leitura (102 medidos em 2026-12-20), e o painel passava dos 5 s do mod.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { datasDoHead, projetoDoRepo } from '../scripts/painel.mjs';

const plano = (id, n) => JSON.stringify({
  entrega: id, spec: 'docs/spec.md',
  tasks: Array.from({ length: n }, (_, i) => ({ id: `T${i + 1}`, titulo: `t${i + 1}`, deps: [], arquivos: [`a${i + 1}.js`] })),
});

/** `arvores`: lista de `{ <id>: texto do plano.json }`; a 1ª é a atual. `datas`: `<índice>/<id>` ⇒ ms (ausente ⇒ `null`). */
function ler(arvores, datas = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'painel datas ')));
  const dirs = arvores.map((planos, i) => {
    const d = join(base, `wt${i}`);
    mkdirSync(d);
    for (const [id, texto] of Object.entries(planos)) {
      mkdirSync(join(d, '.harness', 'entregas', id), { recursive: true });
      writeFileSync(join(d, '.harness', 'entregas', id, 'plano.json'), texto);
    }
    return d;
  });
  const consultas = [];
  const projeto = projetoDoRepo({
    atual: dirs[0], cfg: {}, idPadrao: '^GM-\\d+$', agoraMs: Date.UTC(2026, 11, 20), fuso: 'America/Sao_Paulo',
    deps: {
      worktreeList: () => ({ ok: true, saida: dirs.map((d, i) => `worktree ${d}\nHEAD ${'a'.repeat(40)}\nbranch refs/heads/b${i}\n`).join('\n') }),
      commitMs: (caminho, rel) => {
        const chave = `${dirs.indexOf(caminho)}/${rel.split('/')[2]}`;
        consultas.push(chave);
        return datas[chave] ?? null;
      },
    },
  });
  const total = (id) => projeto.linhas.find((l) => l.id === id)?.tasks?.total;
  return { consultas, total, linhas: projeto.linhas };
}

describe('painel: data do plano só quando as versões diferem', () => {
  test('planos-iguais-nao-consultam-o-git: 3 entregas em 3 árvores, mesma versão ⇒ 0 consultas e as tasks aparecem', () => {
    const mesma = { 'GM-1': plano('GM-1', 1), 'GM-2': plano('GM-2', 2), 'GM-3': plano('GM-3', 3) };
    const r = ler([mesma, mesma, mesma]);
    assert.deepEqual(r.consultas, []);
    assert.deepEqual(['GM-1', 'GM-2', 'GM-3'].map(r.total), [1, 2, 3], JSON.stringify(r.linhas.map((l) => l.motivo)));
  });

  test('plano-numa-arvore-so-nao-consulta: sem outra versão não há escolha', () => {
    const r = ler([{}, { 'GM-1': plano('GM-1', 2) }]);
    assert.deepEqual(r.consultas, []);
    assert.equal(r.total('GM-1'), 2);
  });

  test('versoes-diferentes-consultam-e-a-mais-nova-vence: só a entrega divergente, em todas as árvores que a têm', () => {
    const r = ler([
      { 'GM-1': plano('GM-1', 1), 'GM-2': plano('GM-2', 2) },
      { 'GM-1': plano('GM-1', 3), 'GM-2': plano('GM-2', 2) },
      { 'GM-1': plano('GM-1', 1) },
    ], { '0/GM-1': 1000, '1/GM-1': 2000, '2/GM-1': 1000 });
    assert.deepEqual(r.consultas.sort(), ['0/GM-1', '1/GM-1', '2/GM-1']);
    assert.equal(r.total('GM-1'), 3);
    assert.equal(r.total('GM-2'), 2);
  });

  test('versao-diferente-sem-data-fica-com-a-atual: alguma árvore sem commit do plano ⇒ a da árvore atual', () => {
    const r = ler([{ 'GM-1': plano('GM-1', 1) }, { 'GM-1': plano('GM-1', 3) }], { '1/GM-1': 2000 });
    assert.equal(r.total('GM-1'), 1);
  });
});

// ───────────────────────────────────────────────────────────────────────── GM-35 T12 (REQ-PNL-1, #105): as datas vêm do git real, numa leitura por HEAD

const SCRIPT_PAINEL = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'painel.mjs');
const ENV_GIT = {
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t.test',
};
/** `git -C dir ...` com identidade e config global vazias; `ts` fixa a data do commit. */
function gitEm(dir, args, ts) {
  const data = ts === undefined ? {} : { GIT_AUTHOR_DATE: `@${ts} +0000`, GIT_COMMITTER_DATE: `@${ts} +0000` };
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...ENV_GIT, ...data } });
}
const gitDoTeste = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...ENV_GIT }, maxBuffer: 64 * 1024 * 1024 });
const tmpGit = (p) => realpathSync(mkdtempSync(join(tmpdir(), p)));
const caminhoDoPlano = (dir, id) => join(dir, '.harness', 'entregas', id, 'plano.json');
function gravarPlano(dir, id, n) {
  mkdirSync(join(dir, '.harness', 'entregas', id), { recursive: true });
  writeFileSync(caminhoDoPlano(dir, id), plano(id, n));
}
/** Tira o plano do índice e da pasta (o que `git rm` faz), mesmo que ele ainda nem tenha sido commitado; sem o plano ⇒ não faz nada. */
function apagarPlano(dir, id) {
  if (!existsSync(caminhoDoPlano(dir, id))) return;
  gitEm(dir, ['add', '-A', '--', '.']);
  gitEm(dir, ['rm', '-q', '-f', '--', `.harness/entregas/${id}/plano.json`]);
}
function commitar(dir, msg, ts) {
  gitEm(dir, ['add', '-A', '--', '.'], ts);
  gitEm(dir, ['commit', '-q', '--allow-empty', '-m', msg], ts);
  return gitEm(dir, ['rev-parse', 'HEAD']).trim();
}
/** Merge que fixa o conteúdo de cada plano: parte da árvore do 1º pai (`-s ours`) e aplica `edicoes` (`id ⇒ n`; `null` apaga). */
function mesclar(dir, ramo, edicoes, msg, ts) {
  gitEm(dir, ['merge', '--no-ff', '--no-commit', '-s', 'ours', ramo], ts);
  for (const [id, n] of Object.entries(edicoes)) {
    if (n === null) apagarPlano(dir, id); else gravarPlano(dir, id, n);
  }
  return commitar(dir, msg, ts);
}
/** A data de `git log -1 --format=%ct <head> -- <plano>`, a referência: `null` sem commit. */
function referencia(dir, head, id) {
  const s = gitEm(dir, ['log', '-1', '--format=%ct', head, '--', `.harness/entregas/${id}/plano.json`]).trim();
  return s === '' ? null : Number(s);
}
/** Compara, para cada HEAD e cada plano que a história já teve, a data nova com a referência; devolve as diferenças. */
function diferencas(dir, heads, ids) {
  const ruins = [];
  for (const head of heads) {
    const novas = datasDoHead(gitDoTeste, dir, head);
    for (const id of ids) {
      const ref = referencia(dir, head, id);
      const nova = novas.get(id) ?? null;
      if (ref !== nova) ruins.push(`${head.slice(0, 7)} ${id}: git ${ref} x novo ${nova}`);
    }
  }
  return ruins;
}

describe('datas dos planos: iguais às de git log -1, de uma leitura por HEAD', { timeout: 120_000 }, () => {
  test('datas-iguais-ao-git-log-1: história com merge (mudado nos 2 lados, lado descartado, mesmo conteúdo nos 2 lados, só um lado, merge que muda, plano apagado)', () => {
    const dir = tmpGit('painel datas merge ');
    gitEm(dir, ['init', '-q', '-b', 'main']);
    for (const id of ['X', 'Y', 'Z', 'W', 'V', 'R', 'M']) gravarPlano(dir, id, 1);
    commitar(dir, 'raiz', 100);
    gitEm(dir, ['checkout', '-q', '-b', 'lado']);
    gravarPlano(dir, 'X', 2); commitar(dir, 's1', 200);
    gravarPlano(dir, 'Y', 2); commitar(dir, 's2', 500);
    gravarPlano(dir, 'Z', 3); commitar(dir, 's3', 600);
    gravarPlano(dir, 'W', 2); const ladoTopo = commitar(dir, 's4', 300);
    gravarPlano(dir, 'Q', 1); commitar(dir, 's5', 350); // só no lado, e o merge o descarta: some até a raiz
    gitEm(dir, ['checkout', '-q', 'main']);
    gravarPlano(dir, 'X', 3); gravarPlano(dir, 'D', 1); gravarPlano(dir, 'T', 1); commitar(dir, 'm1', 400);
    gravarPlano(dir, 'Z', 3); commitar(dir, 'm2', 250);
    // T nasceu na main e o merge o apaga: o merge é igual ao 2º pai (que nunca o teve), então para o git T nunca existiu nesta linha
    const merge = mesclar(dir, 'lado', { X: 2, Z: 3, W: 2, V: 5, T: null }, 'merge', 700);
    apagarPlano(dir, 'D');
    commitar(dir, 'm3', 800);
    chmodSync(caminhoDoPlano(dir, 'M'), 0o755); // só o modo muda: a árvore muda, o blob não
    const topo = commitar(dir, 'm4', 900);
    const ids = ['X', 'Y', 'Z', 'W', 'V', 'R', 'M', 'D', 'N', 'Q', 'T'];
    const novas = datasDoHead(gitDoTeste, dir, topo);
    // os valores esperados, um por armadilha: o commit mais novo que tocou o plano daria outro número em X, Y e Z
    assert.deepEqual(Object.fromEntries(ids.map((id) => [id, novas.get(id) ?? null])), { X: 200, Y: 100, Z: 250, W: 300, V: 700, R: 100, M: 900, D: 800, N: null, Q: null, T: null });
    const heads = gitEm(dir, ['rev-list', '--all']).split('\n').filter(Boolean);
    assert.ok(heads.includes(merge) && heads.includes(ladoTopo) && heads.includes(topo));
    assert.deepEqual(diferencas(dir, heads, ids), []);
  });

  test('datas-iguais-ao-git-log-1 (histórias sorteadas): 3 sementes, merges com cada resolução, datas fora de ordem', () => {
    for (const semente of [7, 19, 123]) {
      let x = semente;
      const sorteio = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
      const dir = tmpGit('painel datas sorteio ');
      gitEm(dir, ['init', '-q', '-b', 'main']);
      const ids = ['GM-1', 'GM-2', 'GM-3', 'GM-4', 'GM-5'];
      for (const id of ids) gravarPlano(dir, id, 1);
      commitar(dir, 'raiz', 1000);
      const ramos = ['main', 'a', 'b'];
      for (const r of ramos.slice(1)) gitEm(dir, ['branch', r, 'main']);
      for (let passo = 0; passo < 36; passo += 1) {
        const ramo = ramos[sorteio(3)];
        gitEm(dir, ['checkout', '-q', ramo]);
        const ts = 1000 + sorteio(8000);
        if (sorteio(10) < 7) {
          for (let k = 0; k < 1 + sorteio(2); k += 1) {
            const id = ids[sorteio(5)];
            if (sorteio(10) === 0) apagarPlano(dir, id); else gravarPlano(dir, id, 1 + sorteio(3));
          }
          commitar(dir, `c${passo}`, ts);
        } else {
          const outro = ramos.filter((r) => r !== ramo)[sorteio(2)];
          const jaIncluido = (() => { try { gitEm(dir, ['merge-base', '--is-ancestor', outro, ramo]); return true; } catch { return false; } })();
          if (jaIncluido) continue;
          const edicoes = {};
          for (const id of ids) {
            const m = sorteio(10);
            const dele = (() => { try { return JSON.parse(gitEm(dir, ['show', `${outro}:.harness/entregas/${id}/plano.json`])).tasks.length; } catch { return null; } })();
            if (m < 4) edicoes[id] = dele; else if (m === 4) edicoes[id] = 1 + sorteio(3);
          }
          mesclar(dir, outro, edicoes, `m${passo}`, ts);
        }
      }
      const todos = gitEm(dir, ['rev-list', '--all']).split('\n').filter(Boolean);
      assert.ok(todos.length > 10, `semente ${semente}: história pequena (${todos.length})`);
      assert.ok(gitEm(dir, ['rev-list', '--merges', '--all']).trim() !== '', `semente ${semente}: sem merge`);
      assert.deepEqual(diferencas(dir, todos.slice(0, 20), ids), [], `semente ${semente}`);
    }
  });
});

// ── o painel de verdade: worktrees reais, git contado por um `git` de mentira na frente do PATH

const IDS40 = Array.from({ length: 40 }, (_, i) => `GM-${i + 1}`);
/**
 * Repo com 6 worktrees e 3 HEADs: a principal (atual) e `w1` em c1 (n=1, a MAIS VELHA), `w2` e `w2b` em c2 (n=2), `wa` e `w3` em c3 (n=3, a mais nova).
 * Com data, vence c3 (3 tasks); sem data, a árvore atual (1 task): o número de tasks diz de onde veio a data.
 */
function repoDeTres(ids = IDS40) {
  const base = tmpGit('painel datas wt ');
  const main = join(base, 'repo');
  mkdirSync(main);
  gitEm(main, ['init', '-q', '-b', 'main']);
  for (const id of ids) gravarPlano(main, id, 1);
  const c1 = commitar(main, 'c1', 1000);
  const wa = join(base, 'wa');
  gitEm(main, ['worktree', 'add', '-q', '-b', 'lado', wa, c1]);
  for (const id of ids) gravarPlano(wa, id, 2);
  const c2 = commitar(wa, 'c2', 2000);
  for (const id of ids) gravarPlano(wa, id, 3);
  const c3 = commitar(wa, 'c3', 3000);
  const dirs = { main, wa };
  for (const [nome, sha] of [['w1', c1], ['w2', c2], ['w2b', c2], ['w3', c3]]) {
    dirs[nome] = join(base, nome);
    gitEm(main, ['worktree', 'add', '-q', '--detach', dirs[nome], sha]);
  }
  return { base, main, wa, dirs, c1, c2, c3, ids, cache: join(main, '.git', 'gabarito-painel-datas.json') };
}
const projetoReal = (r, deps = {}, idPadrao = '^GM-\\d+$') => projetoDoRepo({ atual: r.main, cfg: {}, idPadrao, agoraMs: Date.UTC(2026, 11, 26), fuso: 'America/Sao_Paulo', deps });
const totalDe = (p, id) => p.linhas.find((l) => l.id === id)?.tasks?.total;
const todosOsTotais = (p, ids) => ids.map((id) => totalDe(p, id));
const lerCache = (r) => JSON.parse(readFileSync(r.cache, 'utf8'));

/** Roda `fn` com um `git` na frente do PATH que anota os argumentos de cada chamada e segue para o git de verdade. */
function comGitContado(fn) {
  const bin = tmpGit('painel datas bin ');
  const log = join(bin, 'chamadas.txt');
  writeFileSync(log, '');
  writeFileSync(join(bin, 'git'), '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$GABARITO_LOG_GIT"\nexec "$GABARITO_GIT_REAL" "$@"\n', { mode: 0o755 });
  const real = (process.env.PATH ?? '').split(':').map((d) => join(d, 'git')).find((c) => { try { accessSync(c, constants.X_OK); return true; } catch { return false; } });
  assert.ok(real, 'git de verdade não achado no PATH');
  const antes = { PATH: process.env.PATH, L: process.env.GABARITO_LOG_GIT, R: process.env.GABARITO_GIT_REAL };
  process.env.PATH = `${bin}:${antes.PATH}`;
  process.env.GABARITO_LOG_GIT = log;
  process.env.GABARITO_GIT_REAL = real;
  let resultado;
  try { resultado = fn(); } finally {
    process.env.PATH = antes.PATH;
    if (antes.L === undefined) delete process.env.GABARITO_LOG_GIT; else process.env.GABARITO_LOG_GIT = antes.L;
    if (antes.R === undefined) delete process.env.GABARITO_GIT_REAL; else process.env.GABARITO_GIT_REAL = antes.R;
  }
  const chamadas = readFileSync(log, 'utf8').split('\n').filter(Boolean);
  return { resultado, chamadas, logs: chamadas.filter((c) => /(^|\s)log(\s|$)/.test(c)) };
}

describe('datas dos planos no painel: uma leitura por HEAD, guardada em disco', { timeout: 180_000 }, () => {
  test('datas-1-leitura-por-head: 40 planos divergentes em 6 worktrees com 3 HEADs ⇒ no máximo 2 processos git por HEAD distinto, e a data nova vence', () => {
    const r = repoDeTres();
    const { resultado: p, logs, chamadas } = comGitContado(() => projetoReal(r));
    assert.ok(logs.length >= 1, `nenhum git log contado: ${JSON.stringify(chamadas)}`);
    assert.ok(logs.length <= 2 * 3, `${logs.length} processos de log para 3 HEADs`);
    assert.deepEqual(todosOsTotais(p, r.ids), r.ids.map(() => 3), 'a data de c3 é a mais nova: vence o plano de 3 tasks');
  });

  test('datas-guardadas-por-head: 2ª leitura com os mesmos HEADs ⇒ 0 processo git de log; commit novo num HEAD ⇒ só ele é relido; HEAD que ninguém usa sai do cache', () => {
    const r = repoDeTres();
    const fria = comGitContado(() => projetoReal(r));
    assert.ok(fria.logs.length >= 1);
    assert.ok(existsSync(r.cache), 'a leitura fria grava o cache');
    const guardado = lerCache(r);
    assert.deepEqual(Object.keys(guardado.heads).sort(), [r.c1, r.c2, r.c3].sort());
    assert.equal(guardado.heads[r.c3]['GM-1'], 3000);
    assert.equal(guardado.heads[r.c1]['GM-1'], 1000);
    const quente = comGitContado(() => projetoReal(r));
    assert.deepEqual(quente.logs, [], 'datas guardadas: nenhum git log');
    assert.deepEqual(todosOsTotais(quente.resultado, r.ids), r.ids.map(() => 3));
    // commit novo na worktree w2 (c2 ⇒ c4): só o HEAD novo é lido, e a data dele vale
    gravarPlano(r.dirs.w2, 'GM-1', 4);
    const c4 = commitar(r.dirs.w2, 'c4', 4000);
    const nova = comGitContado(() => projetoReal(r));
    assert.equal(nova.logs.length, 1, `só o HEAD novo: ${JSON.stringify(nova.logs)}`);
    assert.equal(totalDe(nova.resultado, 'GM-1'), 4);
    assert.equal(totalDe(nova.resultado, 'GM-2'), 3);
    assert.ok(existsSync(r.cache), 'o HEAD novo regrava o cache');
    assert.deepEqual(Object.keys(lerCache(r).heads).sort(), [r.c1, r.c2, r.c3, c4].sort());
    // HEAD que nenhuma worktree usa mais (w2 volta a c2): c4 sai do cache sem nenhum git log
    gitEm(r.dirs.w2, ['checkout', '-q', '--detach', r.c2]);
    const poda = comGitContado(() => projetoReal(r));
    assert.deepEqual(poda.logs, []);
    assert.deepEqual(Object.keys(lerCache(r).heads).sort(), [r.c1, r.c2, r.c3].sort());
    // lixo de HEAD antigo no arquivo, com tudo guardado: sai na gravação seguinte
    const c = lerCache(r);
    c.heads['1'.repeat(40)] = { 'GM-1': 5 };
    writeFileSync(r.cache, JSON.stringify(c));
    const velho = comGitContado(() => projetoReal(r));
    assert.deepEqual(velho.logs, []);
    assert.deepEqual(Object.keys(lerCache(r).heads).sort(), [r.c1, r.c2, r.c3].sort());
    // a leitura que não muda nada não regrava o arquivo
    const antes = statSync(r.cache).mtimeMs;
    comGitContado(() => projetoReal(r));
    assert.equal(statSync(r.cache).mtimeMs, antes);
  });

  test('datas-cache-ruim: cache ausente, JSON inválido, forma errada, grande demais ou pasta sem escrita ⇒ as mesmas datas, sem erro', () => {
    const r = repoDeTres();
    const resposta = (p) => todosOsTotais(p, r.ids);
    const verdade = r.ids.map(() => 3);
    // o cache que mente: c2 parece a mais nova. Íntegro é lido (controle: o cache vale); com QUALQUER desvio de forma, o arquivo inteiro cai
    const fraude = () => ({ v: 1, heads: { [r.c1]: Object.fromEntries(r.ids.map((id) => [id, 1])), [r.c2]: Object.fromEntries(r.ids.map((id) => [id, 4000000000])), [r.c3]: Object.fromEntries(r.ids.map((id) => [id, 1])) } });
    writeFileSync(r.cache, JSON.stringify(fraude()));
    assert.deepEqual(resposta(projetoReal(r)), r.ids.map(() => 2), 'controle: cache íntegro é o que vale');
    const quebras = {
      vazio: () => '',
      'json inválido': () => '{nao json',
      'lista no lugar do objeto': () => '[]',
      'versão outra': () => JSON.stringify({ ...fraude(), v: 2 }),
      'heads como lista': () => JSON.stringify({ v: 1, heads: [] }),
      'sha fora da forma': () => JSON.stringify({ ...fraude(), heads: { ...fraude().heads, zz: {} } }),
      'head sem objeto': () => JSON.stringify({ ...fraude(), heads: { ...fraude().heads, [r.c1]: 5 } }),
      'id com barra': () => { const f = fraude(); f.heads[r.c3]['a/b'] = 1; return JSON.stringify(f); },
      'data em texto': () => { const f = fraude(); f.heads[r.c3]['GM-1'] = '4000000000'; return JSON.stringify(f); },
      'data negativa': () => { const f = fraude(); f.heads[r.c3]['GM-1'] = -1; return JSON.stringify(f); },
      'data fracionária': () => { const f = fraude(); f.heads[r.c3]['GM-1'] = 1.5; return JSON.stringify(f); },
      'data acima do limite': () => { const f = fraude(); f.heads[r.c3]['GM-1'] = 1e13; return JSON.stringify(f); },
      'arquivo acima de 1 MiB': () => JSON.stringify(fraude()) + ' '.repeat(1100000),
    };
    for (const [nome, texto] of Object.entries(quebras)) {
      writeFileSync(r.cache, texto());
      assert.deepEqual(resposta(projetoReal(r)), verdade, nome);
      const regravado = lerCache(r);
      assert.equal(regravado.heads[r.c3]['GM-1'], 3000, `${nome}: o arquivo volta a ser o que o git diz`);
      assert.equal(regravado.heads[r.c2]['GM-1'], 2000, nome);
    }
    // ausente
    const sem = repoDeTres();
    assert.equal(existsSync(sem.cache), false);
    assert.deepEqual(resposta(projetoReal(sem)), verdade);
    assert.equal(existsSync(sem.cache), true);
    // sem onde escrever: pasta que não existe; caminho que é uma pasta (a troca falha e nada sobra); pasta sem permissão
    const fora = tmpGit('painel datas fora ');
    const t1 = repoDeTres();
    assert.deepEqual(resposta(projetoReal(t1, { cachePath: join(fora, 'sem', 'pasta', 'c.json') })), verdade);
    assert.equal(existsSync(join(fora, 'sem')), false);
    const t2 = repoDeTres();
    mkdirSync(join(fora, 'e-pasta'));
    assert.deepEqual(resposta(projetoReal(t2, { cachePath: join(fora, 'e-pasta') })), verdade);
    assert.deepEqual(readdirSync(fora).filter((n) => n.endsWith('.tmp')), [], 'o arquivo vizinho da troca não fica');
    if (process.getuid?.() !== 0) {
      const t3 = repoDeTres();
      mkdirSync(join(fora, 'ro'));
      chmodSync(join(fora, 'ro'), 0o500);
      try {
        assert.deepEqual(resposta(projetoReal(t3, { cachePath: join(fora, 'ro', 'c.json') })), verdade);
        assert.deepEqual(readdirSync(join(fora, 'ro')), []);
      } finally { chmodSync(join(fora, 'ro'), 0o700); }
    }
    // sem lugar nenhum (cachePath null): recalcula
    assert.deepEqual(resposta(projetoReal(repoDeTres(), { cachePath: null })), verdade);
  });

  test('datas-cache-teto: o arquivo só é gravado até o teto em bytes (no limite exato grava, 1 acima não)', () => {
    const r = repoDeTres(['GM-1', 'GM-2']);
    projetoReal(r);
    const tamanho = statSync(r.cache).size;
    const a = repoDeTres(['GM-1', 'GM-2']);
    assert.deepEqual(todosOsTotais(projetoReal(a, { cacheMax: tamanho }), a.ids), [3, 3]);
    assert.equal(existsSync(a.cache), true, 'no limite exato grava');
    const b = repoDeTres(['GM-1', 'GM-2']);
    assert.deepEqual(todosOsTotais(projetoReal(b, { cacheMax: tamanho - 1 }), b.ids), [3, 3]);
    assert.equal(existsSync(b.cache), false, 'um byte acima do teto não grava');
  });

  test('datas-sem-git-e-nao-versionado: pasta sem git ⇒ sem data, a árvore atual vence e o painel avisa; plano que nunca foi commitado ⇒ sem data, sem aviso', () => {
    const base = tmpGit('painel datas sem git ');
    const dirs = [join(base, 'a'), join(base, 'b')];
    dirs.forEach((d, i) => { mkdirSync(d); for (const id of ['GM-1', 'GM-2', 'GM-3']) gravarPlano(d, id, i === 0 ? 1 : 3); });
    const lista = () => ({ ok: true, saida: dirs.map((d) => `worktree ${d}\nHEAD ${'a'.repeat(40)}\nbranch refs/heads/x\n`).join('\n') });
    const { resultado: p, logs } = comGitContado(() => projetoDoRepo({ atual: dirs[0], cfg: {}, idPadrao: '^GM-\\d+$', agoraMs: Date.UTC(2026, 11, 26), fuso: 'America/Sao_Paulo', deps: { worktreeList: lista } }));
    assert.deepEqual(['GM-1', 'GM-2', 'GM-3'].map((id) => totalDe(p, id)), [1, 1, 1]);
    assert.ok(p.avisos.some((a) => a.includes('datas dos planos')), JSON.stringify(p.avisos));
    assert.equal(logs.length, 1, `o HEAD que falhou é lido 1 vez, não 1 por plano: ${JSON.stringify(logs)}`);
    const r = repoDeTres(['GM-1']);
    gravarPlano(r.main, 'GM-900', 1);
    gravarPlano(r.wa, 'GM-900', 3);
    const q = projetoReal(r);
    assert.equal(totalDe(q, 'GM-900'), 1, 'sem commit em nenhuma: vale a árvore atual');
    assert.equal(totalDe(q, 'GM-1'), 3);
    assert.deepEqual(q.avisos.filter((a) => a.includes('datas dos planos')), []);
  });

  test('datas-teto-da-leitura: com as datas guardadas, painel.mjs estado abre no máximo 20 processos git ao todo (a 1ª leitura abre o git log de cada HEAD a mais)', () => {
    const r = repoDeTres();
    const estado = () => comGitContado(() => {
      const s = spawnSync(process.execPath, [SCRIPT_PAINEL, 'estado'], { cwd: r.main, encoding: 'utf8', timeout: 60_000, env: { ...process.env, ...ENV_GIT } });
      assert.equal(s.status, 0, s.stderr);
      return JSON.parse(s.stdout.split('\n').filter(Boolean).at(-1));
    });
    const fria = estado();
    assert.equal(fria.resultado.ok, true);
    assert.ok(fria.logs.length >= 1 && fria.logs.length <= 2 * 3, JSON.stringify(fria.logs));
    const quente = estado();
    assert.deepEqual(quente.logs, []);
    assert.ok(quente.chamadas.length <= 20, `${quente.chamadas.length} processos git:\n${quente.chamadas.join('\n')}`);
    const linhas = quente.resultado.estado.projeto.linhas;
    assert.deepEqual(r.ids.map((id) => linhas.find((l) => l.id === id)?.tasks?.total), r.ids.map(() => 3), 'o estado do CLI usa as datas guardadas');
  });

  test('datas-saida-fora-da-forma: git que devolve lixo, pai que não veio ou erro ⇒ sem data, aviso, nada gravado (a data nunca é inventada)', () => {
    const r = repoDeTres(['GM-1']);
    const h = 'a'.repeat(40);
    const lista = (c) => projetoReal(r, { git: c });
    const casos = {
      'lança': () => { throw new Error('git morreu'); },
      'sem cabeçalho do HEAD': () => '',
      'HEAD que não está no log': () => `@${'b'.repeat(40)} 100 \n`,
      'pai que não veio': () => `@${r.c3} 100 ${h}\n:100644 100644 ${'0'.repeat(40)} ${'1'.repeat(40)} M\t.harness/entregas/GM-1/plano.json\n`,
      'sha do cabeçalho ruim': () => `@${r.c3} 100 \n@xyz 100 \n`,
      'linha de arquivo sem tabulação': () => `@${r.c3} 100 \n:100644 100644 a b M\n`,
      'data do cabeçalho ruim': () => `@${r.c3} cem \n`,
      'pai ruim': () => `@${r.c3} 100 zzz\n`,
      'linha de arquivo antes de qualquer commit': () => ':100644 100644 a b M\t.harness/entregas/GM-1/plano.json\n',
      'linha de arquivo com campo a menos': () => `@${r.c3} 100 \n:100644 100644 a M\t.harness/entregas/GM-1/plano.json\n`,
    };
    for (const [nome, git] of Object.entries(casos)) {
      const p = lista(git);
      assert.equal(totalDe(p, 'GM-1'), 1, `${nome}: sem data vale a árvore atual`);
      assert.ok(p.avisos.some((a) => a.includes('datas dos planos')), nome);
      assert.equal(existsSync(r.cache), false, `${nome}: nada gravado`);
    }
    // controle: o mesmo gancho com o git de verdade dá a data (o plano de 3 tasks, o mais novo)
    assert.equal(totalDe(projetoReal(r, { git: gitDoTeste }), 'GM-1'), 3);
  });

  test('datas-id-fora-da-lista-segura: id que o git cita entre aspas na saída não passa pelo log único e cai no git por plano, com a mesma data', () => {
    const id = 'PBI"1';
    const r = repoDeTres([id]);
    const p = projetoReal(r, {}, '^PBI"\\d+$');
    assert.equal(totalDe(p, id), 3);
  });

  test('datas-sem-head-na-lista: worktree sem HEAD legível (linha ausente ou sem commit) usa o git por plano, com a mesma data e sem aviso', () => {
    const r = repoDeTres(['GM-1', 'GM-2']);
    const lista = gitEm(r.main, ['worktree', 'list', '--porcelain']);
    const troca = (f) => lista.split('\n').map(f).join('\n');
    for (const saida of [lista.split('\n').filter((l) => !l.startsWith('HEAD ')).join('\n'), troca((l) => (l.startsWith('HEAD ') ? `HEAD ${'0'.repeat(40)}` : l)), troca((l) => (l.startsWith('HEAD ') ? 'HEAD nao-e-sha' : l))]) {
      const p = projetoReal(r, { worktreeList: () => ({ ok: true, saida }) });
      assert.deepEqual(todosOsTotais(p, r.ids), [3, 3]);
      assert.deepEqual(p.avisos.filter((a) => a.includes('datas dos planos')), []);
    }
  });

  test('datas-cache-em-repo-bare: repositório bare guarda o cache na pasta dele, e a data vale', () => {
    const r = repoDeTres(['GM-1', 'GM-2']);
    const bare = join(r.base, 'bare.git');
    gitEm(r.base, ['clone', '-q', '--bare', r.main, bare]);
    const a = join(r.base, 'ba');
    const b = join(r.base, 'bb');
    gitEm(bare, ['worktree', 'add', '-q', '--detach', a, r.c1]);
    gitEm(bare, ['worktree', 'add', '-q', '--detach', b, r.c3]);
    const p = projetoDoRepo({ atual: a, cfg: {}, idPadrao: '^GM-\\d+$', agoraMs: Date.UTC(2026, 11, 26), fuso: 'America/Sao_Paulo' });
    assert.deepEqual(todosOsTotais(p, r.ids), [3, 3]);
    assert.ok(existsSync(join(bare, 'gabarito-painel-datas.json')), 'o cache fica na pasta do repositório bare');
    assert.equal(JSON.parse(readFileSync(join(bare, 'gabarito-painel-datas.json'), 'utf8')).heads[r.c3]['GM-1'], 3000);
  });
});