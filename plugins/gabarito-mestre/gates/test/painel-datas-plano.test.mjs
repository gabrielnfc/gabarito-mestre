/**
 * `projetoDoRepo`: a data do último commit do `plano.json` só serve para escolher entre versões DIFERENTES do mesmo plano. Com a mesma versão em toda
 * worktree, nenhuma consulta ao git: eram entregas × worktrees processos por leitura (102 medidos em 2026-12-20), e o painel passava dos 5 s do mod.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataDoPlano, lerLogDoHead, projetoDoRepo } from '../scripts/painel.mjs';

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
/** A data (s) de cada `id` pedido no `head`, pelo log único e a caminhada do painel (`null` = sem commit); log incompleto (pai que o git não mostrou) lança no painel e aqui vira falha de asserção. */
function lerDatas(dir, head, ids) {
  const datas = new Map();
  assert.doesNotThrow(() => {
    const log = lerLogDoHead(gitDoTeste, dir, head);
    for (const id of ids) datas.set(id, dataDoPlano(log, id));
  }, `${head.slice(0, 7)}: o log trouxe todo commit e todo pai`);
  return datas;
}
/** Compara, para cada HEAD e cada plano que a história já teve, a data nova com a referência; devolve as diferenças. */
function diferencas(dir, heads, ids) {
  const ruins = [];
  for (const head of heads) {
    const novas = lerDatas(dir, head, ids);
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
    const novas = lerDatas(dir, topo, ids);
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

  test('datas-iguais-ao-git-log-1 (full-history): merge igual ao 2º pai em todos os planos e plano que só mudou na linha do 1º pai ⇒ a data de git log -1, não a da história simplificada', () => {
    const dir = tmpGit('painel datas fh ');
    gitEm(dir, ['init', '-q', '-b', 'main']);
    gravarPlano(dir, 'X', 1); gravarPlano(dir, 'Y', 1);
    commitar(dir, 'raiz', 100);
    gitEm(dir, ['checkout', '-q', '-b', 'lado']);
    gravarPlano(dir, 'Y', 2); commitar(dir, 'lado', 250);
    gitEm(dir, ['checkout', '-q', 'main']);
    gravarPlano(dir, 'X', 2); commitar(dir, 'a', 200);
    gravarPlano(dir, 'X', 1); commitar(dir, 'b', 300); // X volta ao que era: o 1º pai tem o X do merge, e o 2º também
    const merge = mesclar(dir, 'lado', { Y: 2 }, 'merge', 400); // a árvore do merge é a do 2º pai (nos planos): um git que podasse o 1º pai (sem --diff-merges, sem --full-history) daria 100 ao X
    // git log -1 por plano: X segue o 1º pai (o 1º em que o X é igual) e acha o commit b; Y só é igual no 2º pai
    assert.deepEqual(lerDatas(dir, merge, ['X', 'Y']), new Map([['X', 300], ['Y', 250]]));
    assert.deepEqual(diferencas(dir, [merge], ['X', 'Y']), []);
  });
});

describe('datas dos planos: a config do repositório não muda o que o git devolve', { timeout: 120_000 }, () => {
  /**
   * História com o que cada flag do `git log` das datas guarda: plano nascido na raiz (`log.showRoot`), plano renomeado sem mudar (`diff.renames`),
   * plano com id fora da lista segura (`core.quotepath`), merge que fixa um plano diferente do 1º pai (`log.diffMerges`) e um commit com assinatura
   * (`log.showSignature`: o git chamaria o programa de gpg a cada commit assinado).
   */
  function historiaDeConfig() {
    const dir = tmpGit('painel datas cfg ');
    gitEm(dir, ['init', '-q', '-b', 'main']);
    for (const id of ['R', 'X', 'A', 'Z', 'GM-é']) gravarPlano(dir, id, 1);
    commitar(dir, 'raiz', 100);
    gitEm(dir, ['checkout', '-q', '-b', 'lado']);
    gravarPlano(dir, 'X', 2); commitar(dir, 's1', 200);
    mkdirSync(join(dir, '.harness', 'entregas', 'B'));
    gitEm(dir, ['mv', '.harness/entregas/A/plano.json', '.harness/entregas/B/plano.json']);
    commitar(dir, 'renomeia', 300);
    gitEm(dir, ['checkout', '-q', 'main']);
    gravarPlano(dir, 'Z', 2); commitar(dir, 'm1', 400);
    mesclar(dir, 'lado', { X: 2, B: 4 }, 'merge', 500);
    gravarPlano(dir, 'S', 1);
    commitar(dir, 'assina', 600);
    const cru = gitEm(dir, ['cat-file', 'commit', 'HEAD']);
    const corte = cru.indexOf('\n\n');
    const assinado = `${cru.slice(0, corte)}\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----${cru.slice(corte)}`;
    const novo = execFileSync('git', ['-C', dir, 'hash-object', '-t', 'commit', '-w', '--stdin'], { input: assinado, encoding: 'utf8', env: { ...process.env, ...ENV_GIT } }).trim();
    gitEm(dir, ['update-ref', 'refs/heads/main', novo]);
    const gpg = join(realpathSync(mkdtempSync(join(tmpdir(), 'painel-gpg-'))), 'gpg');
    writeFileSync(gpg, `#!/bin/sh\necho chamado >> "${gpg}.chamadas"\nexit 1\n`, { mode: 0o755 });
    writeFileSync(`${gpg}.chamadas`, '');
    return { dir, gpg, topo: novo, ids: ['R', 'X', 'A', 'B', 'Z', 'S'] };
  }
  const CONFIGS = {
    'log.showRoot=false': [['log.showRoot', 'false']],
    'core.quotepath=true': [['core.quotepath', 'true']],
    'diff.renames=true': [['diff.renames', 'true']],
    'diff.renames=copies': [['diff.renames', 'copies']],
    'core.abbrev=4': [['core.abbrev', '4']],
    'log.diffMerges=off': [['log.diffMerges', 'off']],
    'log.diffMerges=separate': [['log.diffMerges', 'separate']],
    'log.diffMerges=combined': [['log.diffMerges', 'combined']],
    'log.diffMerges=dense-combined': [['log.diffMerges', 'dense-combined']],
    'log.showSignature=true': [['log.showSignature', 'true']],
    'color.ui=always': [['color.ui', 'always']],
    'diff.relative=true': [['diff.relative', 'true']],
    'log.diffMerges=remerge': [['log.diffMerges', 'remerge']],
  };

  test('datas-config-do-repo: cada flag do git log das datas tem a config contrária no repositório, e a data segue igual à de git log -1', () => {
    const h = historiaDeConfig();
    const heads = gitEm(h.dir, ['rev-list', '--all']).split('\n').filter(Boolean);
    assert.ok(heads.includes(h.topo));
    // controle: sem config nenhuma, os números que cada flag protege (a raiz, o renomeado, o merge) e a igualdade com a referência
    const base = lerDatas(h.dir, h.topo, h.ids);
    assert.deepEqual(Object.fromEntries(h.ids.map((id) => [id, base.get(id) ?? null])), { R: 100, X: 200, A: 100, B: 500, Z: 400, S: 600 });
    assert.deepEqual(diferencas(h.dir, heads, h.ids), []);
    for (const [nome, pares] of Object.entries(CONFIGS)) {
      for (const [k, v] of pares) gitEm(h.dir, ['config', k, v]);
      if (nome === 'log.showSignature=true') gitEm(h.dir, ['config', 'gpg.program', h.gpg]);
      writeFileSync(`${h.gpg}.chamadas`, '');
      const novas = lerDatas(h.dir, h.topo, h.ids);
      assert.equal(readFileSync(`${h.gpg}.chamadas`, 'utf8'), '', `${nome}: o git não chama o programa de assinatura`);
      assert.deepEqual(Object.fromEntries(h.ids.map((id) => [id, novas.get(id) ?? null])), Object.fromEntries(h.ids.map((id) => [id, base.get(id) ?? null])), nome);
      for (const head of heads) {
        const todas = lerDatas(h.dir, head, h.ids);
        for (const id of h.ids) assert.equal(todas.get(id) ?? null, referencia(h.dir, head, id), `${nome}: ${head.slice(0, 7)} ${id}`);
      }
      for (const [k] of pares) gitEm(h.dir, ['config', '--unset', k]);
    }
  });
});

// ── o custo do cálculo: só o que foi pedido, dentro do orçamento (as duas dimensões: commits e planos)

/**
 * História linear de `commits` commits feita por `git fast-import` (rápida): o plano GM-i (1 task) nasce no commit i*passo (i de 1 a `planos`, o passo reparte os
 * planos pela história) e `muda` (`commit ⇒ i`) passa o plano GM-i a 2 tasks naquele commit. Cada commit também muda um arquivo qualquer.
 */
function historiaLonga(commits, planos, muda = {}) {
  const dir = tmpGit('painel datas longa ');
  gitEm(dir, ['init', '-q', '-b', 'main']);
  const partes = [];
  const dado = (t) => partes.push(`data ${Buffer.byteLength(t)}\n${t}\n`);
  const passo = Math.floor(commits / (planos + 1));
  for (let c = 0; c < commits; c += 1) {
    partes.push(`commit refs/heads/main\ncommitter t <t@t.test> ${1000000 + c} +0000\n`);
    dado(`c${c}`);
    partes.push('M 100644 inline src/f.txt\n');
    dado(`v${c}`);
    const nasce = c % passo === 0 && c / passo >= 1 && c / passo <= planos ? c / passo : null;
    for (const [i, n] of [[nasce, 1], [muda[c] ?? null, 2]]) {
      if (i === null) continue;
      partes.push(`M 100644 inline .harness/entregas/GM-${i}/plano.json\n`);
      dado(plano(`GM-${i}`, n));
    }
  }
  execFileSync('git', ['-C', dir, 'fast-import', '--quiet'], { input: partes.join(''), env: { ...process.env, ...ENV_GIT } });
  gitEm(dir, ['reset', '-q', '--hard', 'main']);
  return dir;
}

describe('datas dos planos: o cálculo roda só sobre o que foi pedido e confere o relógio', { timeout: 180_000 }, () => {
  for (const k of [1, 40]) {
    test(`datas-so-o-pedido (${k} divergentes): 700 commits e 300 planos, 2 HEADs ⇒ 1 log por HEAD e 1 caminhada por (HEAD, plano divergente), nunca por plano da história; o cache guarda só o que foi calculado`, () => {
      const muda = Object.fromEntries(Array.from({ length: k }, (_, j) => [650 + j, 5 + j]));
      const dir = historiaLonga(700, 300, muda);
      const velho = gitEm(dir, ['rev-parse', 'main~99']).trim(); // o commit 600: antes de todo plano mudar
      const novo = gitEm(dir, ['rev-parse', 'main']).trim();
      gitEm(dir, ['worktree', 'add', '-q', '--detach', `${dir}-wb`, velho]);
      const caminhadas = [];
      const projeto = () => projetoDoRepo({ atual: dir, cfg: {}, idPadrao: '^GM-\\d+$', agoraMs: Date.UTC(2026, 11, 26), fuso: 'America/Sao_Paulo', deps: { aoCaminhar: (head, id) => caminhadas.push(`${head.slice(0, 7)} ${id}`) } });
      const fria = comGitContado(projeto);
      const divergentes = Array.from({ length: k }, (_, j) => `GM-${5 + j}`);
      assert.equal(fria.logs.length, 2, JSON.stringify(fria.logs));
      assert.deepEqual([...caminhadas].sort(), divergentes.flatMap((id) => [`${velho.slice(0, 7)} ${id}`, `${novo.slice(0, 7)} ${id}`]).sort(), 'só os divergentes, em cada HEAD');
      for (const id of divergentes) assert.equal(fria.resultado.linhas.find((l) => l.id === id).tasks.total, 2, `${id}: a data do commit que mudou o plano vence`);
      const cache = JSON.parse(readFileSync(join(dir, '.git', 'gabarito-painel-datas.json'), 'utf8'));
      assert.deepEqual(Object.values(cache.heads).map((porId) => Object.keys(porId).length), [k, k], 'por HEAD só os planos pedidos, não os 300 da história');
      assert.equal(cache.heads[novo][divergentes[0]], 1000000 + 650);
      caminhadas.length = 0;
      const quente = comGitContado(projeto);
      assert.deepEqual([quente.logs, caminhadas], [[], []], 'tudo guardado: nenhum log, nenhuma caminhada');
    });
  }

  test('datas-caminhada-confere-o-relogio: a caminhada do plano pergunta ao orçamento a cada 256 passos e para ao esgotar; a leitura do log, a cada 4096 linhas', () => {
    const dir = historiaLonga(4500, 1); // o plano nasce no commit 2250: a caminhada passa de 5 mil passos; o log passa de 4096 linhas (e de 8192 não)
    const topo = gitEm(dir, ['rev-parse', 'main']).trim();
    const log = lerLogDoHead(gitDoTeste, dir, topo);
    let chamadas = 0;
    const contando = () => { chamadas += 1; return false; };
    assert.equal(dataDoPlano(log, 'GM-1', contando), 1000000 + 2250);
    assert.ok(chamadas >= 20 && chamadas <= 40, `a cada 256 passos: ${chamadas} conferências`);
    assert.throws(() => dataDoPlano(log, 'GM-1', () => true), { code: 'ETIMEDOUT' });
    let n = 0;
    assert.throws(() => dataDoPlano(log, 'GM-1', () => ++n >= 3), { code: 'ETIMEDOUT' });
    assert.equal(n, 3, 'para na 3ª conferência, no passo 512, não depois');
    let ausente;
    assert.doesNotThrow(() => { ausente = dataDoPlano(log, 'GM-404', () => true); }, 'plano que o histórico nunca teve: sem caminhada, nada a conferir');
    assert.equal(ausente, null);
    let lidas = 0;
    lerLogDoHead(gitDoTeste, dir, topo, 10000, () => { lidas += 1; return false; });
    assert.equal(lidas, 1, 'a cada 4096 linhas: 1 conferência para um log de 4096 a 8191 linhas');
    assert.throws(() => lerLogDoHead(gitDoTeste, dir, topo, 10000, () => true), { code: 'ETIMEDOUT' });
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
/** Quantas datas (HEAD x plano) o cache tem. */
const entradas = (c) => Object.values(c.heads).reduce((n, porId) => n + Object.keys(porId).length, 0);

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
    const fraude = () => ({ v: 2, heads: { [r.c1]: Object.fromEntries(r.ids.map((id) => [id, 1])), [r.c2]: Object.fromEntries(r.ids.map((id) => [id, 4000000000])), [r.c3]: Object.fromEntries(r.ids.map((id) => [id, 1])) } });
    writeFileSync(r.cache, JSON.stringify(fraude()));
    assert.deepEqual(resposta(projetoReal(r)), r.ids.map(() => 2), 'controle: cache íntegro é o que vale');
    const quebras = {
      vazio: () => '',
      'json inválido': () => '{nao json',
      'lista no lugar do objeto': () => '[]',
      'versão 1 (a forma antiga, sem o "sem commit" explícito): vira vazio, sem erro': () => JSON.stringify({ ...fraude(), v: 1 }),
      'versão a frente': () => JSON.stringify({ ...fraude(), v: 3 }),
      'heads como lista': () => JSON.stringify({ v: 2, heads: [] }),
      'head nulo (null só vale no lugar da data de um id)': () => JSON.stringify({ ...fraude(), heads: { ...fraude().heads, [r.c1]: null } }),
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
      let lido;
      assert.doesNotThrow(() => { lido = projetoReal(r); }, `${nome}: cache ruim nunca derruba a leitura`);
      assert.deepEqual(resposta(lido), verdade, nome);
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
    assert.equal(entradas(lerCache(a)), 6, 'no limite exato grava os 3 HEADs x 2 planos, o arquivo inteiro');
    assert.equal(statSync(a.cache).size, tamanho);
    const b = repoDeTres(['GM-1', 'GM-2']);
    assert.deepEqual(todosOsTotais(projetoReal(b, { cacheMax: tamanho - 1 }), b.ids), [3, 3]);
    // cada data é gravada ao ser calculada: o arquivo que já cabia fica, o que passaria do teto por 1 byte não é gravado, e o arquivo nunca passa do teto
    assert.ok(!existsSync(b.cache) || statSync(b.cache).size <= tamanho - 1, 'nunca passa do teto');
    assert.ok(!existsSync(b.cache) || entradas(lerCache(b)) < 6, 'um byte acima do teto: a última data não é gravada');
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

  test('datas-sem-commit-so-na-arvore-atual: plano sem commit na árvore atual e versionado em outra ⇒ vale a árvore atual; o "sem commit" fica guardado por HEAD e não relê o log', () => {
    const r = repoDeTres(['GM-1']);
    gravarPlano(r.main, 'GM-901', 1); // só na árvore atual, nunca commitado
    gravarPlano(r.wa, 'GM-901', 3);
    const c4 = commitar(r.wa, 'c4', 4000);
    const fria = comGitContado(() => projetoReal(r));
    assert.equal(totalDe(fria.resultado, 'GM-901'), 1, 'sem data na árvore atual: vale ela (a data 0 daria o plano de 3 tasks)');
    assert.equal(totalDe(fria.resultado, 'GM-1'), 3);
    const c = lerCache(r);
    assert.equal(c.heads[r.c1]['GM-901'], null, 'o "sem commit" fica explícito no HEAD');
    assert.equal(c.heads[c4]['GM-901'], 4000);
    const quente = comGitContado(() => projetoReal(r));
    assert.deepEqual(quente.logs, [], 'o "sem commit" guardado não relê o log');
    assert.equal(totalDe(quente.resultado, 'GM-901'), 1);
  });

  test('datas-id-que-falta-no-head-guardado: HEAD guardado sem o plano pedido ⇒ relê o log só desse HEAD e caminha só por esse plano', () => {
    const r = repoDeTres(['GM-1', 'GM-2']);
    projetoReal(r);
    const c = lerCache(r);
    delete c.heads[r.c3]['GM-2'];
    writeFileSync(r.cache, JSON.stringify(c));
    const caminhadas = [];
    const q = comGitContado(() => projetoReal(r, { aoCaminhar: (head, id) => caminhadas.push([head, id]) }));
    assert.equal(q.logs.length, 1, JSON.stringify(q.logs));
    assert.deepEqual(caminhadas, [[r.c3, 'GM-2']]);
    assert.deepEqual(todosOsTotais(q.resultado, r.ids), [3, 3]);
    assert.equal(lerCache(r).heads[r.c3]['GM-2'], 3000);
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
    // log que só se mostra ruim no meio: a caminhada do 1º plano acha o pai que não veio e o HEAD inteiro fica sem data, mesmo o plano seguinte, que se resolveria sem passar por ele
    const r2 = repoDeTres(['GM-1', 'GM-2']);
    const arq = (id, blob) => `:100644 100644 ${'0'.repeat(40)} ${blob.repeat(40)} M\t.harness/entregas/${id}/plano.json\n`;
    const meio = (cwd, args) => (args[args.indexOf('log') + 1] === r2.c3
      ? `@${r2.c3} 300 ${r2.c2}\n\n${arq('GM-1', '1')}${arq('GM-2', '2')}@${r2.c2} 200 ${h}\n\n${arq('GM-2', '3')}`
      : '');
    const q = projetoReal(r2, { git: meio });
    assert.deepEqual([totalDe(q, 'GM-1'), totalDe(q, 'GM-2')], [1, 1]);
    assert.equal(existsSync(r2.cache), false, 'o HEAD de log ruim não grava plano nenhum, nem o que a caminhada resolveria');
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

// ── o orçamento das datas: o mod mata `painel.mjs estado` aos 5 s, então as datas têm um orçamento TOTAL por leitura e cada HEAD lido é gravado na hora

/**
 * Repo com `n` HEADs distintos: a principal em c1 (1 task), a branch `lado` em cn (n tasks, a mais nova) e uma worktree solta em cada commit do meio
 * (c2 a c(n-1)), na ordem da lista. Com data vence cn; sem data, a árvore atual (1 task).
 */
function repoDeHeads(n, ids = ['GM-1', 'GM-2']) {
  const base = tmpGit('painel datas hs ');
  const main = join(base, 'repo');
  mkdirSync(main);
  gitEm(main, ['init', '-q', '-b', 'main']);
  for (const id of ids) gravarPlano(main, id, 1);
  const shas = [commitar(main, 'c1', 1000)];
  const wa = join(base, 'wa');
  gitEm(main, ['worktree', 'add', '-q', '-b', 'lado', wa, shas[0]]);
  for (let i = 2; i <= n; i += 1) {
    for (const id of ids) gravarPlano(wa, id, i);
    shas.push(commitar(wa, `c${i}`, 1000 * i));
  }
  for (let i = 2; i < n; i += 1) gitEm(main, ['worktree', 'add', '-q', '--detach', join(base, `w${i}`), shas[i - 1]]);
  return { base, main, wa, shas, ids, cache: join(main, '.git', 'gabarito-painel-datas.json') };
}
const heads = (r) => (existsSync(r.cache) ? Object.keys(lerCache(r).heads) : []);
const avisosDeDatas = (p) => p.avisos.filter((a) => a.includes('datas dos planos'));
const avisoDeTempo = (a) => a.includes('tempo esgotado');

/** Relógio de mentira (ms) e um `git` de mentira em que cada chamada custa `custo` nele: passou do prazo dado pelo painel ⇒ gasta o prazo e lança `ETIMEDOUT`, como o `execFileSync`. */
function gitCaro(custo, aoChamar = () => {}) {
  let t = 0;
  const chamadas = [];
  const git = (cwd, args, prazo) => {
    chamadas.push({ args, prazo });
    aoChamar(chamadas.length);
    if (custo > prazo) { t += prazo; throw Object.assign(new Error('prazo'), { code: 'ETIMEDOUT' }); }
    t += custo;
    return gitDoTeste(cwd, args);
  };
  return { chamadas, deps: (orcamentoMs, mais = {}) => ({ git, relogio: () => t, orcamentoMs, ...mais }) };
}

describe('datas dos planos: o orçamento total da leitura e a gravação a cada HEAD', { timeout: 180_000 }, () => {
  test('datas-orcamento-total: o prazo de cada git é o que resta do orçamento; estourou ⇒ vale o que foi lido, o resto sem data, 1 aviso, e a volta seguinte abre menos logs até 0', () => {
    const r = repoDeHeads(4);
    const visto = [];
    const g1 = gitCaro(1000, () => visto.push(heads(r).length));
    const v1 = projetoReal(r, g1.deps(2500));
    assert.deepEqual(g1.chamadas.map((c) => c.prazo), [2500, 1500, 500], 'cada git recebe o que resta; o 4º HEAD nem abre (nada restou)');
    assert.deepEqual(visto, [0, 1, 2], 'cada HEAD lido é gravado na hora, antes do git do próximo');
    assert.equal(heads(r).length, 2, 'o HEAD que passou do prazo não é gravado');
    assert.deepEqual(avisosDeDatas(v1).map(avisoDeTempo), [true], 'um só aviso, o do tempo');
    assert.ok(avisosDeDatas(v1)[0].includes('continua de onde parou') && !avisosDeDatas(v1)[0].includes('segue sem data'), `avançou e guardou: a volta seguinte continua: ${avisosDeDatas(v1)[0]}`);
    assert.equal(totalDe(v1, 'GM-1'), 1, 'leitura parcial (c1 e c4 com data, c2 e c3 sem): o total é o da árvore atual, nunca o de uma data inventada');
    const g2 = gitCaro(1000);
    const v2 = projetoReal(r, g2.deps(2500));
    assert.deepEqual(g2.chamadas.map((c) => c.prazo), [2500, 1500], 'a volta seguinte abre só o que falta, com o orçamento inteiro');
    assert.equal(heads(r).length, 4);
    assert.deepEqual(avisosDeDatas(v2), []);
    assert.equal(totalDe(v2, 'GM-1'), 4, 'com todas as datas, vence o HEAD mais novo');
    const g3 = gitCaro(1000);
    const v3 = projetoReal(r, g3.deps(2500));
    assert.deepEqual(g3.chamadas, []);
    assert.equal(totalDe(v3, 'GM-1'), 4);
    // no limite exato: 2 git de 1000 gastam os 2000, o 3º HEAD não abre e o aviso sai (o orçamento zerado não é "ainda resta"); o 2º log gastou o último ms, então a caminhada dele não cabe e ele não é gravado
    const r2 = repoDeHeads(4);
    const g4 = gitCaro(1000);
    const v4 = projetoReal(r2, g4.deps(2000));
    assert.deepEqual(g4.chamadas.map((c) => c.prazo), [2000, 1000]);
    assert.deepEqual(avisosDeDatas(v4).map(avisoDeTempo), [true]);
    assert.equal(heads(r2).length, 1);
    // o orçamento é da leitura inteira, e a caminhada entra: o log que gasta tudo deixa a caminhada sem começar, nada é guardado, e o aviso diz que o HEAD sozinho não coube
    const r3 = repoDeHeads(2);
    const g5 = gitCaro(1000);
    const v5 = projetoReal(r3, g5.deps(1000));
    assert.deepEqual(g5.chamadas.map((c) => c.prazo), [1000], 'o 2º HEAD nem abre');
    assert.deepEqual(heads(r3), [], 'caminhada sem orçamento: nada guardado');
    assert.equal(totalDe(v5, 'GM-1'), 1);
    assert.ok(avisoDeTempo(avisosDeDatas(v5)[0]) && avisosDeDatas(v5)[0].includes('segue sem data') && !avisosDeDatas(v5)[0].includes('continua'), `sem avanço: o aviso não promete continuar: ${avisosDeDatas(v5)[0]}`);
    // avanço só conta se ficou guardado: sem onde gravar (nenhum cache, acima do teto, caminho que é pasta), a volta seguinte recomeça do zero e o aviso não pode prometer o contrário
    const pasta = tmpGit('painel datas pasta ');
    for (const [nome, mais] of [['sem cache', { cachePath: null }], ['acima do teto', { cacheMax: 10 }], ['caminho que é pasta', { cachePath: pasta }]]) {
      const g6 = gitCaro(1000);
      const v6 = projetoReal(repoDeHeads(4), g6.deps(2500, mais));
      assert.equal(avisosDeDatas(v6).length, 1, nome);
      assert.ok(avisoDeTempo(avisosDeDatas(v6)[0]) && avisosDeDatas(v6)[0].includes('segue sem data') && !avisosDeDatas(v6)[0].includes('continua'), `${nome}: ${avisosDeDatas(v6)[0]}`);
    }
  });

  test('datas-orcamento-acabou-entre-heads: o orçamento que acaba depois da última caminhada de um HEAD e antes do log do próximo também avisa, e o que foi guardado fica', () => {
    const r = repoDeHeads(4);
    let n = 0;
    // o relógio salta depois da 4ª conferência: criação, prazo do log do 1º HEAD e a 1ª e a 2ª caminhada (cada uma confere no passo 0); o prazo do log do 2º HEAD já o encontra esgotado
    const p = projetoReal(r, { git: gitDoTeste, relogio: () => (++n <= 4 ? 0 : 99999), orcamentoMs: 1000 });
    assert.deepEqual(Object.keys(lerCache(r).heads), [r.shas[0]]);
    assert.deepEqual(Object.keys(lerCache(r).heads[r.shas[0]]).sort(), ['GM-1', 'GM-2']);
    assert.deepEqual(avisosDeDatas(p).map(avisoDeTempo), [true], 'o log que nem abriu também é tempo esgotado');
    assert.ok(avisosDeDatas(p)[0].includes('continua de onde parou'));
  });

  test('datas-head-por-head: o orçamento que acaba deixa HEADs inteiros por ler, não um pedaço de cada: a caminhada de cada plano cobra do mesmo orçamento', () => {
    const r = repoDeHeads(4);
    let t = 0;
    // cada git gasta 10 ms e cada caminhada 1000 ms do orçamento de 2500 ms: cabem o log do 1º HEAD e as 2 caminhadas dele, e o 2º HEAD fica sem nenhuma
    const git = (cwd, args) => { t += 10; return gitDoTeste(cwd, args); };
    const p = projetoReal(r, { git, relogio: () => t, orcamentoMs: 2500, aoCaminhar: () => { t += 1000; } });
    const c = lerCache(r);
    assert.deepEqual(Object.keys(c.heads), [r.shas[0]], 'só o 1º HEAD guardado, e inteiro');
    assert.deepEqual(Object.keys(c.heads[r.shas[0]]).sort(), ['GM-1', 'GM-2']);
    assert.deepEqual(avisosDeDatas(p).map(avisoDeTempo), [true]);
  });

  test('datas-orcamento-por-plano: o git por plano (HEAD fora da lista) gasta do mesmo orçamento e, esgotado, não abre mais processo', () => {
    const r = repoDeHeads(4);
    const lista = gitEm(r.main, ['worktree', 'list', '--porcelain']).split('\n\n').filter((b) => b.trim() !== '');
    // a última worktree (w3) fica sem HEAD legível: as datas dela vão pelo git por plano
    const saida = lista.map((b, i) => (i === lista.length - 1 ? b.split('\n').filter((l) => !l.startsWith('HEAD ')).join('\n') : b)).join('\n\n');
    const g = gitCaro(1000);
    const p = projetoReal(r, g.deps(3500, { worktreeList: () => ({ ok: true, saida }) }));
    assert.deepEqual(g.chamadas.map((c) => c.prazo), [3500, 2500, 1500, 500], '3 logs de HEAD e depois o git por plano, no mesmo orçamento');
    assert.ok(g.chamadas.at(-1).args.includes('-1'), 'o último é o git por plano');
    assert.deepEqual(avisosDeDatas(p).map(avisoDeTempo), [true]);
  });

  test('datas-cache-fundido-na-gravacao: gravar relê o arquivo: o HEAD que outra leitura gravou fica, o que ninguém usa mais sai, e o arquivo é trocado (nunca escrito por cima)', () => {
    const r = repoDeHeads(4);
    const velho = '9'.repeat(40);
    const visto = [];
    let inodeAntes = null;
    const g = gitCaro(10, (n) => {
      visto.push(heads(r).sort());
      if (n === 1) {
        // outra leitura, ao mesmo tempo, gravou o HEAD c4 (com uma data que só ela tem) e deixou um HEAD que nenhuma worktree usa
        // (e, no HEAD que vamos ler, uma data de um plano que ainda não calculamos: a gravação junta plano por plano, não troca o HEAD inteiro)
        writeFileSync(r.cache, JSON.stringify({ v: 2, heads: { [r.shas[3]]: { 'GM-1': 4242, 'GM-2': 4243 }, [r.shas[0]]: { 'GM-2': 77 }, [velho]: { 'GM-1': 1 } } }));
        inodeAntes = statSync(r.cache).ino;
      }
    });
    projetoReal(r, g.deps(60000));
    assert.equal(g.chamadas.length, 3, 'o HEAD que a outra leitura gravou não é lido de novo');
    assert.deepEqual(heads(r).sort(), [...r.shas].sort(), 'ficam os 4 HEADs em uso; o velho sai');
    assert.equal(lerCache(r).heads[r.shas[3]]['GM-1'], 4242, 'a data da outra leitura é a que fica');
    assert.deepEqual(lerCache(r).heads[r.shas[0]], { 'GM-1': 1000, 'GM-2': 77 }, 'no mesmo HEAD, a data da outra leitura e a nossa ficam juntas');
    assert.deepEqual(visto[1], [r.shas[0], r.shas[3]].sort(), 'o HEAD lido sai na hora, junto do que já estava no arquivo, sem o velho');
    assert.notEqual(statSync(r.cache).ino, inodeAntes, 'o arquivo é trocado por rename, não escrito por cima');
    assert.deepEqual(readdirSync(join(r.main, '.git')).filter((n) => n.endsWith('.tmp')), [], 'o vizinho da troca não fica');
  });

  test('datas-orcamento-cli: painel.mjs estado com git lento de mentira e corte aos 5 s: rc 0 sempre, e cada volta abre menos logs até 0', () => {
    const r = repoDeHeads(4);
    const lento = gitLento(1500);
    const voltas = [];
    for (let i = 0; i < 8; i += 1) {
      const v = estadoCli(r, lento);
      assert.equal(v.s.signal, null, `volta ${i + 1}: o corte aos 5 s não pode matar o estado`);
      assert.equal(v.s.status, 0, `volta ${i + 1}: ${v.s.stderr}`);
      voltas.push({ abertos: v.abertos, guardados: heads(r).length, tempo: v.avisos.filter(avisoDeTempo).length, totalGM1: totalDe(v.estado.projeto, 'GM-1') });
      if (voltas.at(-1).abertos === 0) break;
    }
    assert.equal(voltas.at(-1).abertos, 0, `sem convergir: ${JSON.stringify(voltas)}`);
    assert.equal(voltas.at(-1).guardados, 4);
    assert.equal(voltas.at(-1).tempo, 0);
    assert.equal(voltas.at(-1).totalGM1, 4, 'com todas as datas, vence o HEAD mais novo');
    assert.equal(voltas[0].tempo, 1, `4 HEADs de 1,5 s (6 s juntos, acima dos 5 s do mod) não cabem no orçamento da 1ª volta: ${JSON.stringify(voltas)}`);
    for (let i = 1; i < voltas.length; i += 1) {
      assert.ok(voltas[i].guardados > voltas[i - 1].guardados || voltas[i].abertos === 0, `volta ${i + 1} sem avançar: ${JSON.stringify(voltas)}`);
      assert.ok(voltas[i].abertos <= voltas[i - 1].abertos, `volta ${i + 1} abre mais logs que a anterior: ${JSON.stringify(voltas)}`);
    }
  });

  test('datas-orcamento-cli-head-unico: HEAD que sozinho não cabe no orçamento ⇒ rc 0 e o aviso em toda volta, sem data e sem cache (o limite declarado)', () => {
    const r = repoDeHeads(1);
    gravarPlano(r.wa, 'GM-1', 7); // não commitado: o plano difere entre as 2 worktrees, que estão no mesmo HEAD
    const lento = gitLento(4000);
    for (let i = 0; i < 2; i += 1) {
      const v = estadoCli(r, lento);
      assert.equal(v.s.signal, null, `volta ${i + 1}`);
      assert.equal(v.s.status, 0, v.s.stderr);
      assert.equal(v.abertos, 1, 'o único HEAD é aberto a cada volta');
      assert.equal(v.avisos.filter(avisoDeTempo).length, 1, `volta ${i + 1}: ${JSON.stringify(v.avisos)}`);
      assert.ok(v.avisos.filter(avisoDeTempo)[0].includes('segue sem data'), `volta ${i + 1}: sem avanço, o aviso diz que o HEAD não cabe: ${v.avisos}`);
      assert.deepEqual(heads(r), []);
      assert.equal(v.estado.projeto.linhas.find((l) => l.id === 'GM-1').tasks.total, 1, 'sem data vale a árvore atual');
    }
  });

  test('datas-orcamento-cli-concorrente: 2 painéis lendo ao mesmo tempo deixam o arquivo íntegro e sem sobra, e uma 3ª volta completa o que faltar', async () => {
    const r = repoDeHeads(4);
    const lento = gitLento(300);
    const roda = () => new Promise((fim) => {
      const f = spawn(process.execPath, [SCRIPT_PAINEL, 'estado'], { cwd: r.main, env: envDoCli(lento), stdio: ['ignore', 'pipe', 'pipe'] });
      f.on('close', (rc, sinal) => fim({ rc, sinal }));
    });
    const fins = await Promise.all([roda(), roda()]);
    assert.deepEqual(fins, [{ rc: 0, sinal: null }, { rc: 0, sinal: null }]);
    const c = lerCache(r);
    assert.equal(c.v, 2);
    assert.ok(Object.keys(c.heads).length >= 1 && Object.keys(c.heads).every((h) => r.shas.includes(h)), JSON.stringify(Object.keys(c.heads)));
    assert.deepEqual(readdirSync(join(r.main, '.git')).filter((n) => n.endsWith('.tmp')), []);
    const v = estadoCli(r, lento);
    assert.equal(v.s.status, 0);
    assert.deepEqual(heads(r).sort(), [...r.shas].sort());
  });
});

const NODE_BIN = process.execPath;
/** `git` de mentira na frente do PATH do processo filho: o `log` dorme `lentoMs` (a lentidão é do teste, não da máquina), anota o início e o fim e segue para o git de verdade. */
function gitLento(lentoMs) {
  const bin = tmpGit('painel datas lento ');
  const log = join(bin, 'chamadas.txt');
  writeFileSync(log, '');
  const real = (process.env.PATH ?? '').split(':').map((d) => join(d, 'git')).find((c) => { try { accessSync(c, constants.X_OK); return true; } catch { return false; } });
  assert.ok(real, 'git de verdade não achado no PATH');
  const texto = [
    `#!${NODE_BIN}`,
    "const { spawnSync } = require('node:child_process');",
    "const { appendFileSync } = require('node:fs');",
    'const args = process.argv.slice(2);',
    "const ehLog = args.includes('log');",
    `if (ehLog) { appendFileSync(${JSON.stringify(log)}, 'inicio\\n'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${lentoMs}); }`,
    `const r = spawnSync(${JSON.stringify(real)}, args, { stdio: 'inherit' });`,
    `if (ehLog) appendFileSync(${JSON.stringify(log)}, 'fim\\n');`,
    'process.exit(r.status ?? 1);',
    '',
  ].join('\n');
  writeFileSync(join(bin, 'git'), texto, { mode: 0o755 });
  return { bin, log };
}
const envDoCli = (lento) => ({ ...process.env, ...ENV_GIT, PATH: `${lento.bin}:${process.env.PATH}` });
/** `painel.mjs estado` de verdade, com o corte aos 5 s do mod; devolve o estado, os avisos e quantos `git log` foram abertos nesta volta. */
function estadoCli(r, lento) {
  writeFileSync(lento.log, '');
  const s = spawnSync(process.execPath, [SCRIPT_PAINEL, 'estado'], { cwd: r.main, encoding: 'utf8', timeout: 5000, killSignal: 'SIGTERM', env: envDoCli(lento) });
  const abertos = readFileSync(lento.log, 'utf8').split('\n').filter((l) => l === 'inicio').length;
  let saida = null;
  try { saida = JSON.parse(s.stdout.split('\n').filter(Boolean).at(-1)); } catch { /* o assert da volta mostra o stderr */ }
  return { s, abertos, estado: saida?.estado, avisos: saida?.avisos ?? [] };
}
